import { taskProjectSelector, readChatProject } from './bot-chat-project'
import type { BotGroupTurn } from '../../shared/bots/bot-group-schema'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { getRepoExecutionHostId } from '../../shared/execution-host/execution-host'
import { BotTaskWorkspaceSchema, type BotTaskWorkspace } from '../../shared/bots/bot-task-workspace'
import { hashCanonical } from '../runtime/rpc/orchestration/mutations/orchestration-mutation-receipt'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import { removeTree } from '../../shared/file-write/windows-transient-lock-removal'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getRepoMainWorktreeId } from '../../shared/worktree/id'
import type { BotGroupRuntime } from './bot-group-runtime'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireRepoLocalGitRoute } from '../workspaces/execution-host/repo-execution-host'
import { compareTaskFolder, copyTaskFolder } from './bot-task-folder-copy'
import { applyTaskFolderChange } from './bot-task-folder-apply'
import {
  allocateSubWorktree,
  type EnsureParallelItemWorkspaceInput,
  type ParallelItemWorkspaceAllocation
} from './bot-task-subworktree-merge'

export type { EnsureParallelItemWorkspaceInput, ParallelItemWorkspaceAllocation }

const catalogQueues = new Map<string, Promise<void>>()

function taskCopyParent(groupId: string): string {
  return join(
    getCanonicalUserDataPath(),
    'task-workspaces',
    createHash('sha256').update(groupId).digest('hex')
  )
}

export async function provisionProjectTaskWorkspace(
  runtime: OrcaRuntimeService,
  projectId: string,
  groupId: string,
  name: string,
  projectHostId?: string
): Promise<BotTaskWorkspace> {
  const selector = taskProjectSelector(projectId, projectHostId)
  const repo = await runtime.showRepo(selector)
  const hostId = getRepoExecutionHostId(repo)
  const db = runtime.getOrchestrationDb()
  const key = {
    callerFingerprint: 'bot-group-workspaces',
    requestId: groupId,
    method: 'provision',
    payloadHash: hashCanonical([repo.id, hostId])
  }
  const begun = db.beginMutationReceipt(key)
  if (begun.disposition === 'completed') {
    return BotTaskWorkspaceSchema.parse(JSON.parse(begun.row.receipt ?? 'null'))
  }
  if (begun.disposition === 'pending') {
    throw new Error(
      `Workspace creation for ${groupId} was interrupted. Inspect its worktree or folder before creating another copy.`
    )
  }
  let binding: BotTaskWorkspace
  try {
    binding = await allocateTaskWorkspace(runtime, selector, repo, hostId, groupId, name)
  } catch (error) {
    // Exact branch creation and exclusive folder allocation refuse any surviving partial copy on retry.
    db.discardPendingMutationReceipt(key.callerFingerprint, key.requestId)
    throw error
  }
  db.completeMutationReceipt({ ...key, receipt: JSON.stringify(binding) })
  return binding
}

export function ensureTaskRunWorkspace(
  groups: BotGroupRuntime,
  groupId: string,
  readOnly: boolean
): Promise<Pick<BotTaskWorkspace, 'workspaceId' | 'path'>> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const group = groups.store.get(groupId)
    const repo = await readChatProject(groups.runtime, group)
    if (group.taskWorkspace) {
      const { workspaceId, path } = group.taskWorkspace
      return { workspaceId, path }
    }
    if (readOnly) {
      return { workspaceId: getRepoMainWorktreeId(repo), path: repo.path }
    }
    const taskWorkspace = await provisionProjectTaskWorkspace(
      groups.runtime,
      repo.id,
      group.id,
      group.name,
      getRepoExecutionHostId(repo)
    )
    groups.store.put({ ...group, taskWorkspace, revision: group.revision + 1 })
    groups.changed(groupId)
    return { workspaceId: taskWorkspace.workspaceId, path: taskWorkspace.path }
  })
}

export async function bindTaskRunWorkspace(
  groups: BotGroupRuntime,
  groupId: string,
  turn: BotGroupTurn,
  readOnly: boolean
) {
  if (turn.workspace) {
    return turn.workspace
  }
  const workspace = await ensureTaskRunWorkspace(groups, groupId, readOnly)
  const current = groups.store.operationMessage(turn.operationId)
  if (!current || current.groupId !== groupId) {
    throw new BotFailureError('groupRequestUnverifiable')
  }
  groups.store.update({
    ...current,
    turns: current.turns.map((item) =>
      item.operationId === turn.operationId ? { ...item, workspace } : item
    )
  })
  return workspace
}

export async function ensureParallelItemWorkspace(
  input: EnsureParallelItemWorkspaceInput
): Promise<ParallelItemWorkspaceAllocation> {
  const primary = await ensureTaskRunWorkspace(input.groups, input.groupId, input.readOnly)
  if (input.readOnly || input.concurrentWritableCount <= 1) {
    return { kind: 'primary', workspace: primary }
  }
  const group = input.groups.store.get(input.groupId)
  if (group.taskWorkspace?.kind !== 'git') {
    return { kind: 'primary', workspace: primary }
  }
  const entry = await allocateSubWorktree({
    store: input.groups.store,
    groupId: input.groupId,
    planId: input.planId,
    itemId: input.itemId,
    operationId: input.operationId,
    round: input.round,
    topologyOrder: input.topologyOrder,
    maxConcurrentSubWorktrees: input.maxConcurrentSubWorktrees,
    groupBranch: group.taskWorkspace.branch,
    groupWorktreePath: group.taskWorkspace.path,
    runtime: input.groups.runtime,
    repoSelector: taskProjectSelector(group.taskWorkspace.repoId, group.taskWorkspace.hostId),
    displayName: `${group.name} · ${input.itemId}`
  })
  return {
    kind: 'sub-worktree',
    workspace: { workspaceId: entry.workspaceId ?? entry.id, path: entry.worktreePath },
    entry
  }
}

async function allocateTaskWorkspace(
  runtime: OrcaRuntimeService,
  selector: ReturnType<typeof taskProjectSelector>,
  repo: Awaited<ReturnType<OrcaRuntimeService['showRepo']>>,
  hostId: string,
  groupId: string,
  name: string
): Promise<BotTaskWorkspace> {
  if (!isFolderRepo(repo)) {
    const { worktree } = await runtime.createManagedWorktree({
      repoSelector: selector,
      name: `task-${groupId}`,
      displayName: name,
      displayNameKind: 'user',
      branchIntent: 'create-exact',
      setupDecision: 'skip',
      promisedAgentChat: true,
      activate: false,
      runHooks: false
    })
    return {
      kind: 'git',
      workspaceId: worktree.id,
      repoId: repo.id,
      hostId: worktree.hostId ?? hostId,
      path: worktree.path,
      branch: worktree.branch.replace(/^refs\/heads\//, ''),
      baseRef: worktree.baseRef,
      baseCommit: worktree.head
    }
  }
  requireRepoLocalGitRoute(repo)
  if (process.platform === 'win32' && isWslUncPath(repo.path)) {
    throw new Error('Create this folder task on the WSL host that owns the project.')
  }
  const parent = taskCopyParent(groupId)
  const path = await copyTaskFolder(repo.path, parent)
  try {
    const projectGroupId =
      repo.projectGroupId ??
      (await runKeyedSerializedOperation(catalogQueues, 'task-workspaces', async () => {
        const parentPath = join(getCanonicalUserDataPath(), 'task-workspaces')
        const existing = runtime
          .requireStore()
          .getProjectGroups?.()
          .find((group) => group.parentPath === parentPath && !group.connectionId)
        return (
          existing ??
          (await runtime.createProjectGroup({
            name: 'Task workspaces',
            parentPath,
            createdFrom: 'manual'
          }))
        ).id
      }))
    const { folderWorkspace } = await runtime.createFolderWorkspace({
      projectGroupId,
      name,
      folderPath: path,
      setupDecision: 'skip',
      agentLaunchMode: 'structured'
    })
    return {
      kind: 'folder',
      repoId: repo.id,
      hostId,
      workspaceId: folderWorkspaceKey(folderWorkspace.id),
      path,
      sourcePath: repo.path
    }
  } catch (error) {
    if (
      !runtime
        .requireStore()
        .getFolderWorkspaces?.()
        ?.some((row) => row.folderPath === path)
    ) {
      await removeTree(parent)
    }
    throw error
  }
}

async function resolveTaskFolderSource(runtime: OrcaRuntimeService, workspace?: BotTaskWorkspace) {
  if (workspace?.kind !== 'folder') {
    throw new Error('This chat has no task folder copy.')
  }
  const repo = await runtime.showRepo(taskProjectSelector(workspace.repoId, workspace.hostId))
  requireRepoLocalGitRoute(repo)
  if (repo.path !== workspace.sourcePath) {
    throw new Error('The original project folder has moved.')
  }
  return repo.path
}

export async function applySelectedTaskChange(
  runtime: OrcaRuntimeService,
  groupId: string,
  workspace: BotTaskWorkspace | undefined,
  path: string,
  revision: string
) {
  const source = await resolveTaskFolderSource(runtime, workspace)
  await applyTaskFolderChange(source, taskCopyParent(groupId), path, revision)
}

export async function taskFolderChanges(
  runtime: OrcaRuntimeService,
  groupId: string,
  workspace?: BotTaskWorkspace,
  after?: string
) {
  const source = await resolveTaskFolderSource(runtime, workspace)
  const rows = await compareTaskFolder(source, taskCopyParent(groupId))
  const start = after === undefined ? 0 : rows.findIndex((row) => row.path > after)
  const changes = start < 0 ? [] : rows.slice(start, start + 100)
  const nextCursor = start + changes.length < rows.length ? changes.at(-1)?.path : undefined
  return { changes, nextCursor }
}

export async function taskWorkspaceStatus(
  runtime: OrcaRuntimeService,
  groupId: string,
  workspace?: BotTaskWorkspace
) {
  if (!workspace) {
    return { workingChanges: 0, unmergedCommits: null }
  }
  if (workspace.kind === 'folder') {
    const source = await resolveTaskFolderSource(runtime, workspace)
    const changes = await compareTaskFolder(source, taskCopyParent(groupId))
    return { workingChanges: changes.length, unmergedCommits: null }
  }
  const selector = `id:${workspace.workspaceId}`
  const [status, comparison] = await Promise.all([
    runtime.getRuntimeGitStatus(selector, {
      includeIgnored: false,
      includeLineStats: false,
      admissionTier: 'interactive'
    }),
    workspace.baseRef
      ? runtime.getRuntimeGitBranchCompare(selector, workspace.baseRef, 'interactive')
      : null
  ])
  return {
    workingChanges:
      status.readError || status.didHitLimit
        ? null
        : new Set(status.entries.map((entry) => entry.path)).size,
    unmergedCommits:
      comparison?.summary.status === 'ready' ? (comparison.summary.commitsAhead ?? null) : null
  }
}
