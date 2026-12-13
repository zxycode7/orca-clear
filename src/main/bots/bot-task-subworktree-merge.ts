import type { SubWorktreeMergeEntry } from '../../shared/bots/bot-task-workspace'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { pruneSubWorktreeCheckout } from './bot-task-subworktree-checkout'
import {
  drainSubWorktreeMergeQueue,
  drainSubWorktreeMergeQueueUnlocked
} from './bot-task-subworktree-drain'
import {
  abortInProgressGitOperation,
  isCommitAncestor,
  pathExists,
  revParseCommit,
  tryRevParseCommit,
  type SubWorktreeGitOptions
} from './bot-task-subworktree-git'
import {
  groupSubWorktreeQueues,
  sortMergeEntriesDeterministically,
  type RecoverPendingSubWorktreeMergesOptions,
  type RecoverPendingSubWorktreeMergesResult
} from './bot-task-subworktree-types'

export { allocateSubWorktree, enqueueSubWorktreeMerge } from './bot-task-subworktree-allocator'
export { drainSubWorktreeMergeQueue }
export {
  DEFAULT_MAX_CONCURRENT_SUBWORKTREES,
  type AllocateSubWorktreeInput,
  type DrainSubWorktreeMergeQueueOptions,
  type DrainSubWorktreeMergeQueueResult,
  type EnqueueSubWorktreeMergeInput,
  type EnsureParallelItemWorkspaceInput,
  type ParallelItemWorkspaceAllocation,
  type RecoverPendingSubWorktreeMergesOptions,
  type RecoverPendingSubWorktreeMergesResult,
  type SubWorktreeIntegrationCheckContext,
  type SubWorktreeIntegrationCheckResult,
  type SubWorktreeMergeConflict,
  type SubWorktreeMergeItemOutcome,
  type SubWorktreeMergeStage
} from './bot-task-subworktree-types'

async function resolveAlreadyLandedCommit(
  repoCwd: string,
  entry: SubWorktreeMergeEntry,
  groupHead: string,
  branchCommit: string | null,
  recordedHead: string | null,
  gitOptions?: SubWorktreeGitOptions
): Promise<string | null> {
  const recordedMerged = entry.mergedCommit
    ? await tryRevParseCommit(repoCwd, entry.mergedCommit, gitOptions)
    : null
  if (recordedMerged && (await isCommitAncestor(repoCwd, recordedMerged, groupHead, gitOptions))) {
    return recordedMerged
  }
  if (
    branchCommit &&
    branchCommit !== entry.baseCommit &&
    (await isCommitAncestor(repoCwd, branchCommit, groupHead, gitOptions))
  ) {
    return branchCommit
  }
  if (
    recordedHead &&
    recordedHead !== entry.baseCommit &&
    (await isCommitAncestor(repoCwd, recordedHead, groupHead, gitOptions))
  ) {
    return recordedHead
  }
  if (
    entry.status === 'merging' &&
    entry.headCommit === entry.baseCommit &&
    (!branchCommit || branchCommit === entry.baseCommit)
  ) {
    return groupHead
  }
  return null
}

async function pruneMergedEntries(
  options: RecoverPendingSubWorktreeMergesOptions,
  repoCwd: string
): Promise<string[]> {
  const prunedIds: string[] = []
  for (const entry of options.store.listSubWorktreeMerges(options.groupId, 'merged')) {
    if (!(await pathExists(entry.worktreePath))) {
      continue
    }
    const pruned = await pruneSubWorktreeCheckout({
      repoCwd,
      worktreePath: entry.worktreePath,
      branch: entry.branch,
      groupBranch: options.groupBranch,
      mergedCommit: entry.mergedCommit,
      runtime: options.runtime,
      workspaceId: entry.workspaceId,
      hostId: options.hostId,
      gitOptions: options.gitOptions
    }).catch(() => false)
    if (pruned) {
      prunedIds.push(entry.id)
    }
  }
  return prunedIds
}

export function recoverPendingSubWorktreeMerges(
  options: RecoverPendingSubWorktreeMergesOptions
): Promise<RecoverPendingSubWorktreeMergesResult> {
  return runKeyedSerializedOperation(groupSubWorktreeQueues, options.groupId, async () => {
    const repoCwd = options.repoPath ?? options.groupWorktreePath
    const pruneAfterMerge = options.pruneAfterMerge ?? true
    const groupHead = await revParseCommit(
      options.groupWorktreePath,
      `refs/heads/${options.groupBranch}`,
      options.gitOptions
    )
    const prunedStaleMerged = pruneAfterMerge ? await pruneMergedEntries(options, repoCwd) : []
    const pending = sortMergeEntriesDeterministically(
      options.store.listPendingSubWorktreeMerges(options.groupId)
    )
    const alreadyMerged: SubWorktreeMergeEntry[] = []
    const abandoned: SubWorktreeMergeEntry[] = []

    for (const entry of pending) {
      const worktreePresent = await pathExists(entry.worktreePath)
      if (worktreePresent) {
        await abortInProgressGitOperation(entry.worktreePath, options.gitOptions)
      }
      const branchCommit = await tryRevParseCommit(
        repoCwd,
        `refs/heads/${entry.branch}`,
        options.gitOptions
      )
      const recordedHead = entry.headCommit
        ? await tryRevParseCommit(repoCwd, entry.headCommit, options.gitOptions)
        : null
      const landed = await resolveAlreadyLandedCommit(
        repoCwd,
        entry,
        groupHead,
        branchCommit,
        recordedHead,
        options.gitOptions
      )
      if (landed) {
        const completed: SubWorktreeMergeEntry = {
          ...entry,
          status: 'merged',
          mergedCommit: landed,
          updatedAt: Date.now()
        }
        options.store.putSubWorktreeMerge(completed)
        if (pruneAfterMerge) {
          await pruneSubWorktreeCheckout({
            repoCwd,
            worktreePath: entry.worktreePath,
            branch: entry.branch,
            groupBranch: options.groupBranch,
            mergedCommit: landed,
            runtime: options.runtime,
            workspaceId: entry.workspaceId,
            hostId: options.hostId,
            gitOptions: options.gitOptions
          }).catch(() => false)
        }
        alreadyMerged.push(completed)
        continue
      }
      if (entry.status === 'merging') {
        const preparedForward =
          entry.mergedCommit &&
          (await isCommitAncestor(repoCwd, groupHead, entry.mergedCommit, options.gitOptions))
            ? entry.mergedCommit
            : null
        const resumableHead = preparedForward ?? branchCommit ?? recordedHead
        if (!worktreePresent || !resumableHead) {
          const dropped: SubWorktreeMergeEntry = {
            ...entry,
            status: 'abandoned',
            updatedAt: Date.now()
          }
          options.store.putSubWorktreeMerge(dropped)
          abandoned.push(dropped)
          continue
        }
        const { mergedCommit: _staleMerged, ...withoutMerged } = entry
        options.store.putSubWorktreeMerge({
          ...withoutMerged,
          headCommit: resumableHead,
          status: 'queued-merge',
          updatedAt: Date.now()
        })
      }
    }

    const resumed = await drainSubWorktreeMergeQueueUnlocked(options.groupId, options)
    return { groupId: options.groupId, alreadyMerged, resumed, abandoned, prunedStaleMerged }
  })
}
