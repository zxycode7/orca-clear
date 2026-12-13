import type { BotTaskWorkspace, SubWorktreeMergeEntry } from '../../shared/bots/bot-task-workspace'
import type { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RuntimeRepoSelector } from '../runtime/workspaces/catalog/runtime-repo-selector'
import type { BotGroupRuntime } from './bot-group-runtime'
import type { BotGroupStore } from './bot-group-store'
import type { SubWorktreeGitOptions } from './bot-task-subworktree-git'

export const DEFAULT_MAX_CONCURRENT_SUBWORKTREES = 4

export const groupSubWorktreeQueues = new Map<string, Promise<void>>()

export type AllocateSubWorktreeInput = {
  store: BotGroupStore
  groupId: string
  planId: string
  itemId: string
  operationId: string
  groupBranch: string
  groupWorktreePath: string
  round?: number
  topologyOrder?: number
  maxConcurrentSubWorktrees?: number
  repoPath?: string
  subWorktreeRootDir?: string
  displayName?: string
  runtime?: OrcaRuntimeService
  repoSelector?: RuntimeRepoSelector
  gitOptions?: SubWorktreeGitOptions
}

export type EnqueueSubWorktreeMergeInput = {
  store: BotGroupStore
  entryId: string
  headCommit?: string
  topologyOrder?: number
  gitOptions?: SubWorktreeGitOptions
}

export type SubWorktreeIntegrationCheckContext = {
  entry: SubWorktreeMergeEntry
  groupBranch: string
  groupWorktreePath: string
  candidateCommit: string
  candidateWorktreePath: string
}

export type SubWorktreeIntegrationCheckResult = { ok: true } | { ok: false; reason: string }

export type SubWorktreeMergeStage =
  | 'before-git-merge'
  | 'after-group-ref-advance'
  | 'after-persist-merged'

export type DrainSubWorktreeMergeQueueOptions = {
  store: BotGroupStore
  groupBranch: string
  groupWorktreePath: string
  repoPath?: string
  runtime?: OrcaRuntimeService
  hostId?: string
  verifyGroupIntegration?: (
    context: SubWorktreeIntegrationCheckContext
  ) => Promise<SubWorktreeIntegrationCheckResult | void>
  pruneAfterMerge?: boolean
  mergeStrategy?: 'rebase' | 'merge'
  stopOnConflict?: boolean
  onStageTransition?: (
    stage: SubWorktreeMergeStage,
    entry: SubWorktreeMergeEntry
  ) => Promise<void> | void
  gitOptions?: SubWorktreeGitOptions
}

export type SubWorktreeMergeConflict = {
  entry: SubWorktreeMergeEntry
  groupBranch: string
  groupBranchCommit: string
  subWorktreeCommit: string
  conflictFiles: string[]
  error: OrcaDiagnosticError
}

export type SubWorktreeMergeItemOutcome =
  | {
      kind: 'merged'
      entry: SubWorktreeMergeEntry
      mergedCommit: string
      fastForward: boolean
      pruned: boolean
    }
  | { kind: 'conflict'; conflict: SubWorktreeMergeConflict }
  | {
      kind: 'verification-failed'
      entry: SubWorktreeMergeEntry
      reason: string
      error: OrcaDiagnosticError
    }

export type DrainSubWorktreeMergeQueueResult = {
  groupId: string
  groupBranch: string
  groupHead: string
  merged: SubWorktreeMergeEntry[]
  conflicts: SubWorktreeMergeConflict[]
  outcomes: SubWorktreeMergeItemOutcome[]
}

export type RecoverPendingSubWorktreeMergesOptions = DrainSubWorktreeMergeQueueOptions & {
  groupId: string
}

export type RecoverPendingSubWorktreeMergesResult = {
  groupId: string
  alreadyMerged: SubWorktreeMergeEntry[]
  resumed: DrainSubWorktreeMergeQueueResult
  abandoned: SubWorktreeMergeEntry[]
  prunedStaleMerged: string[]
}

export type EnsureParallelItemWorkspaceInput = {
  groups: BotGroupRuntime
  groupId: string
  planId: string
  itemId: string
  operationId: string
  readOnly: boolean
  concurrentWritableCount: number
  round?: number
  topologyOrder?: number
  maxConcurrentSubWorktrees?: number
}

export type ParallelItemWorkspaceAllocation =
  | { kind: 'primary'; workspace: Pick<BotTaskWorkspace, 'workspaceId' | 'path'> }
  | {
      kind: 'sub-worktree'
      workspace: Pick<BotTaskWorkspace, 'workspaceId' | 'path'>
      entry: SubWorktreeMergeEntry
    }

export function sortMergeEntriesDeterministically(
  entries: readonly SubWorktreeMergeEntry[]
): SubWorktreeMergeEntry[] {
  return [...entries].sort(
    (a, b) =>
      (a.topologyOrder ?? 0) - (b.topologyOrder ?? 0) ||
      a.createdAt - b.createdAt ||
      a.id.localeCompare(b.id)
  )
}
