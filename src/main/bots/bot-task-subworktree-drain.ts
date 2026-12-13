import type { SubWorktreeMergeEntry } from '../../shared/bots/bot-task-workspace'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { pruneSubWorktreeCheckout } from './bot-task-subworktree-checkout'
import {
  fastForwardGroupBranch,
  integrateSubWorktreeOntoTarget,
  isCommitAncestor,
  resetSubWorktreeHard,
  revParseCommit
} from './bot-task-subworktree-git'
import {
  groupSubWorktreeQueues,
  sortMergeEntriesDeterministically,
  type DrainSubWorktreeMergeQueueOptions,
  type DrainSubWorktreeMergeQueueResult,
  type SubWorktreeMergeConflict,
  type SubWorktreeMergeItemOutcome
} from './bot-task-subworktree-types'

function buildConflictError(args: {
  entry: SubWorktreeMergeEntry
  groupBranch: string
  groupBranchCommit: string
  subWorktreeCommit: string
  conflictFiles: string[]
}): OrcaDiagnosticError {
  const preview = args.conflictFiles.slice(0, 3).join(', ')
  const summary =
    args.conflictFiles.length > 0
      ? `Sub-worktree "${args.entry.branch}" conflicts with "${args.groupBranch}" in ${args.conflictFiles.length} file(s): ${preview}.`
      : `Sub-worktree "${args.entry.branch}" conflicts with "${args.groupBranch}".`
  return new OrcaDiagnosticError('E_WORKSPACE_CONFLICT', summary, {
    remediation:
      'Dispatch a bounded conflict-resolution turn in the sub-worktree or escalate to human decision; both commits remain intact.',
    details: {
      entryId: args.entry.id,
      groupId: args.entry.groupId,
      itemId: args.entry.itemId,
      branch: args.entry.branch,
      groupBranch: args.groupBranch,
      subWorktreeCommit: args.subWorktreeCommit,
      groupBranchCommit: args.groupBranchCommit,
      conflictFileCount: args.conflictFiles.length,
      ...(args.conflictFiles.length > 0 ? { conflictFiles: args.conflictFiles.join(', ') } : {})
    }
  })
}

async function runIntegrationVerification(
  options: DrainSubWorktreeMergeQueueOptions,
  mergingEntry: SubWorktreeMergeEntry,
  candidateCommit: string
): Promise<{ ok: true } | { ok: false; reason: string; error: OrcaDiagnosticError }> {
  if (!options.verifyGroupIntegration) {
    return { ok: true }
  }
  try {
    const result = await options.verifyGroupIntegration({
      entry: mergingEntry,
      groupBranch: options.groupBranch,
      groupWorktreePath: options.groupWorktreePath,
      candidateCommit,
      candidateWorktreePath: mergingEntry.worktreePath
    })
    if (result && !result.ok) {
      return {
        ok: false,
        reason: result.reason,
        error: new OrcaDiagnosticError('E_GATE_FAILED', result.reason, {
          details: {
            entryId: mergingEntry.id,
            branch: mergingEntry.branch,
            groupBranch: options.groupBranch
          }
        })
      }
    }
    return { ok: true }
  } catch (error) {
    const diagnostic =
      error instanceof OrcaDiagnosticError
        ? error
        : new OrcaDiagnosticError(
            'E_GATE_FAILED',
            error instanceof Error ? error.message : 'Group integration verification failed.',
            {
              details: {
                entryId: mergingEntry.id,
                branch: mergingEntry.branch,
                groupBranch: options.groupBranch
              },
              cause: error
            }
          )
    return { ok: false, reason: diagnostic.message, error: diagnostic }
  }
}

export async function drainSubWorktreeMergeQueueUnlocked(
  groupId: string,
  options: DrainSubWorktreeMergeQueueOptions
): Promise<DrainSubWorktreeMergeQueueResult> {
  const repoCwd = options.repoPath ?? options.groupWorktreePath
  const strategy = options.mergeStrategy ?? 'rebase'
  const stopOnConflict = options.stopOnConflict ?? true
  const pruneAfterMerge = options.pruneAfterMerge ?? true
  const queued = sortMergeEntriesDeterministically(
    options.store.listSubWorktreeMerges(groupId, 'queued-merge')
  )
  const merged: SubWorktreeMergeEntry[] = []
  const conflicts: SubWorktreeMergeConflict[] = []
  const outcomes: SubWorktreeMergeItemOutcome[] = []
  let groupHead = await revParseCommit(
    options.groupWorktreePath,
    `refs/heads/${options.groupBranch}`,
    options.gitOptions
  )

  for (const entry of queued) {
    const originalHead = await revParseCommit(
      entry.worktreePath,
      entry.headCommit ?? 'HEAD',
      options.gitOptions
    )
    const mergingEntry: SubWorktreeMergeEntry = {
      ...entry,
      headCommit: originalHead,
      status: 'merging',
      updatedAt: Date.now()
    }
    options.store.putSubWorktreeMerge(mergingEntry)
    await options.onStageTransition?.('before-git-merge', mergingEntry)

    const fastForward =
      groupHead === entry.baseCommit ||
      (await isCommitAncestor(repoCwd, groupHead, originalHead, options.gitOptions))
    let candidateCommit = originalHead
    if (!fastForward) {
      const integrated = await integrateSubWorktreeOntoTarget({
        worktreePath: entry.worktreePath,
        targetCommit: groupHead,
        strategy,
        gitOptions: options.gitOptions
      })
      if (integrated.kind === 'conflict') {
        const conflictedEntry: SubWorktreeMergeEntry = {
          ...mergingEntry,
          status: 'conflict',
          headCommit: originalHead,
          conflictBaseCommit: groupHead,
          conflictFiles: integrated.conflictFiles,
          conflictReason: integrated.reason,
          updatedAt: Date.now()
        }
        options.store.putSubWorktreeMerge(conflictedEntry)
        const error = buildConflictError({
          entry: conflictedEntry,
          groupBranch: options.groupBranch,
          groupBranchCommit: groupHead,
          subWorktreeCommit: originalHead,
          conflictFiles: integrated.conflictFiles
        })
        const conflict: SubWorktreeMergeConflict = {
          entry: conflictedEntry,
          groupBranch: options.groupBranch,
          groupBranchCommit: groupHead,
          subWorktreeCommit: originalHead,
          conflictFiles: integrated.conflictFiles,
          error
        }
        conflicts.push(conflict)
        outcomes.push({ kind: 'conflict', conflict })
        if (stopOnConflict) {
          break
        }
        continue
      }
      candidateCommit = integrated.candidateCommit
    }

    const verification = await runIntegrationVerification(options, mergingEntry, candidateCommit)
    if (!verification.ok) {
      if (!fastForward) {
        await resetSubWorktreeHard(entry.worktreePath, originalHead, options.gitOptions)
      }
      const failedEntry: SubWorktreeMergeEntry = {
        ...mergingEntry,
        status: 'conflict',
        headCommit: originalHead,
        conflictBaseCommit: groupHead,
        conflictReason: verification.reason,
        updatedAt: Date.now()
      }
      options.store.putSubWorktreeMerge(failedEntry)
      outcomes.push({
        kind: 'verification-failed',
        entry: failedEntry,
        reason: verification.reason,
        error: verification.error
      })
      if (stopOnConflict) {
        break
      }
      continue
    }

    // Persist candidate commit before advancing groupBranch so mid-merge crashes recover idempotently.
    const preparedEntry: SubWorktreeMergeEntry = {
      ...mergingEntry,
      mergedCommit: candidateCommit,
      updatedAt: Date.now()
    }
    options.store.putSubWorktreeMerge(preparedEntry)

    const landedCommit = await fastForwardGroupBranch({
      groupWorktreePath: options.groupWorktreePath,
      groupBranch: options.groupBranch,
      targetCommit: candidateCommit,
      gitOptions: options.gitOptions
    })
    groupHead = landedCommit
    await options.onStageTransition?.('after-group-ref-advance', preparedEntry)

    const mergedEntry: SubWorktreeMergeEntry = {
      ...preparedEntry,
      status: 'merged',
      mergedCommit: landedCommit,
      updatedAt: Date.now()
    }
    options.store.putSubWorktreeMerge(mergedEntry)
    await options.onStageTransition?.('after-persist-merged', mergedEntry)

    const pruned = pruneAfterMerge
      ? await pruneSubWorktreeCheckout({
          repoCwd,
          worktreePath: entry.worktreePath,
          branch: entry.branch,
          groupBranch: options.groupBranch,
          mergedCommit: landedCommit,
          runtime: options.runtime,
          workspaceId: entry.workspaceId,
          hostId: options.hostId,
          gitOptions: options.gitOptions
        }).catch(() => false)
      : false

    merged.push(mergedEntry)
    outcomes.push({
      kind: 'merged',
      entry: mergedEntry,
      mergedCommit: landedCommit,
      fastForward,
      pruned
    })
  }

  return { groupId, groupBranch: options.groupBranch, groupHead, merged, conflicts, outcomes }
}

export function drainSubWorktreeMergeQueue(
  groupId: string,
  options: DrainSubWorktreeMergeQueueOptions
): Promise<DrainSubWorktreeMergeQueueResult> {
  return runKeyedSerializedOperation(groupSubWorktreeQueues, groupId, () =>
    drainSubWorktreeMergeQueueUnlocked(groupId, options)
  )
}
