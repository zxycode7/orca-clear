import { randomUUID } from 'node:crypto'
import type { SubWorktreeMergeEntry } from '../../shared/bots/bot-task-workspace'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import {
  buildSubWorktreeBranchName,
  createSubWorktreeCheckout,
  pruneSubWorktreeCheckout
} from './bot-task-subworktree-checkout'
import { isWorktreeClean, pathExists, revParseCommit } from './bot-task-subworktree-git'
import {
  DEFAULT_MAX_CONCURRENT_SUBWORKTREES,
  groupSubWorktreeQueues,
  type AllocateSubWorktreeInput,
  type EnqueueSubWorktreeMergeInput
} from './bot-task-subworktree-types'

export function allocateSubWorktree(
  input: AllocateSubWorktreeInput
): Promise<SubWorktreeMergeEntry> {
  return runKeyedSerializedOperation(groupSubWorktreeQueues, input.groupId, async () => {
    const maxConcurrent = input.maxConcurrentSubWorktrees ?? DEFAULT_MAX_CONCURRENT_SUBWORKTREES
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new OrcaDiagnosticError(
        'E_BUDGET_EXCEEDED',
        `Invalid maxConcurrentSubWorktrees limit: ${maxConcurrent}.`
      )
    }
    const existingEntries = input.store.listSubWorktreeMerges(input.groupId)
    const reusable = existingEntries.find(
      (entry) => entry.operationId === input.operationId && entry.status === 'active'
    )
    if (reusable && (await pathExists(reusable.worktreePath))) {
      return reusable
    }
    const activeEntries = existingEntries.filter(
      (entry) => entry.status !== 'merged' && entry.status !== 'abandoned'
    )
    if (activeEntries.length >= maxConcurrent) {
      throw new OrcaDiagnosticError(
        'E_BUDGET_EXCEEDED',
        `Group already has ${activeEntries.length} active sub-worktree(s), reaching the limit of ${maxConcurrent}.`,
        {
          remediation:
            'Wait for active sub-worktrees to merge and prune, or raise maxConcurrentSubWorktrees.',
          details: {
            groupId: input.groupId,
            activeCount: activeEntries.length,
            limit: maxConcurrent
          }
        }
      )
    }
    const baseCommit = await revParseCommit(
      input.groupWorktreePath,
      `refs/heads/${input.groupBranch}`,
      input.gitOptions
    )
    const round = input.round ?? 1
    const branch = buildSubWorktreeBranchName(input.groupId, input.itemId, round)
    const checkout = await createSubWorktreeCheckout({
      groupId: input.groupId,
      itemId: input.itemId,
      branch,
      baseCommit,
      groupBranch: input.groupBranch,
      groupWorktreePath: input.groupWorktreePath,
      repoPath: input.repoPath,
      subWorktreeRootDir: input.subWorktreeRootDir,
      displayName: input.displayName,
      runtime: input.runtime,
      repoSelector: input.repoSelector,
      gitOptions: input.gitOptions
    })
    const now = Date.now()
    const entry: SubWorktreeMergeEntry = {
      id: randomUUID(),
      groupId: input.groupId,
      planId: input.planId,
      itemId: input.itemId,
      operationId: input.operationId,
      ...(checkout.workspaceId ? { workspaceId: checkout.workspaceId } : {}),
      round,
      topologyOrder: input.topologyOrder ?? 0,
      branch: checkout.branch,
      worktreePath: checkout.worktreePath,
      baseCommit,
      status: 'active',
      createdAt: now,
      updatedAt: now
    }
    try {
      input.store.putSubWorktreeMerge(entry)
    } catch (error) {
      await pruneSubWorktreeCheckout({
        repoCwd: input.repoPath ?? input.groupWorktreePath,
        worktreePath: checkout.worktreePath,
        branch: checkout.branch,
        groupBranch: input.groupBranch,
        allowUnmergedDelete: true,
        runtime: input.runtime,
        workspaceId: checkout.workspaceId,
        gitOptions: input.gitOptions
      }).catch(() => undefined)
      throw error
    }
    return entry
  })
}

export async function enqueueSubWorktreeMerge(
  input: EnqueueSubWorktreeMergeInput
): Promise<SubWorktreeMergeEntry> {
  const initial = input.store.getSubWorktreeMerge(input.entryId)
  if (!initial) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Sub-worktree merge entry "${input.entryId}" was not found.`
    )
  }
  return runKeyedSerializedOperation(groupSubWorktreeQueues, initial.groupId, async () => {
    const current = input.store.getSubWorktreeMerge(input.entryId)
    if (!current) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_BOUNDARY',
        `Sub-worktree merge entry "${input.entryId}" was not found.`
      )
    }
    if (current.status === 'merged') {
      return current
    }
    if (current.status === 'abandoned') {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_CONFLICT',
        `Sub-worktree "${current.branch}" is abandoned and cannot be queued for merge.`
      )
    }
    if (!(await isWorktreeClean(current.worktreePath, input.gitOptions))) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_CONFLICT',
        `Sub-worktree "${current.branch}" has uncommitted changes and cannot be queued for merge.`,
        {
          remediation: 'Commit or discard changes in the sub-worktree before queuing for merge.',
          details: { entryId: current.id, branch: current.branch }
        }
      )
    }
    const headCommit = await revParseCommit(
      current.worktreePath,
      input.headCommit ?? 'HEAD',
      input.gitOptions
    )
    const {
      conflictBaseCommit: _clearedBase,
      conflictFiles: _clearedFiles,
      conflictReason: _clearedReason,
      ...withoutConflict
    } = current
    const queued: SubWorktreeMergeEntry = {
      ...withoutConflict,
      headCommit,
      ...(input.topologyOrder !== undefined ? { topologyOrder: input.topologyOrder } : {}),
      status: 'queued-merge',
      updatedAt: Date.now()
    }
    input.store.putSubWorktreeMerge(queued)
    return queued
  })
}
