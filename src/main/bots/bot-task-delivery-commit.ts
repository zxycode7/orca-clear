import type { BotGroupRuntime } from './bot-group-runtime'
import type { BotTaskWorkspace } from '../../shared/bots/bot-task-workspace'
import type { BotGroupTurn } from '../../shared/bots/bot-group-schema'
import { isReadOnlyProjectChatSession } from '../../shared/bots/project-chat-session-id'
import { normalizeExecutionHostId } from '../../shared/execution-host/execution-host'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireRepoLocalGitRoute } from '../workspaces/execution-host/repo-execution-host'

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/

/** A delivery trailer names a Git artifact. It does not establish that the provider finished its turn. */
async function findTaskDeliveryCommit(
  runtime: OrcaRuntimeService,
  workspace: BotTaskWorkspace | undefined,
  turn: BotGroupTurn
): Promise<{ commit: string; subject?: string } | undefined> {
  if (workspace?.kind !== 'git' || isReadOnlyProjectChatSession(turn.sessionId)) {
    return
  }
  const hostId = normalizeExecutionHostId(workspace.hostId)
  if (
    !hostId ||
    !oid.test(workspace.baseCommit) ||
    turn.workspace?.workspaceId !== workspace.workspaceId
  ) {
    throw new Error('The recorded Git workspace cannot be verified.')
  }
  const repo = await runtime.showRepo({ selector: `id:${workspace.repoId}`, hostId })
  requireRepoLocalGitRoute(repo)
  const tree = await runtime.showManagedWorktree(`id:${workspace.workspaceId}`)
  if (
    tree.repoId !== repo.id ||
    tree.path !== workspace.path ||
    tree.path !== turn.workspace.path ||
    tree.branch.replace(/^refs\/heads\//, '') !== workspace.branch
  ) {
    throw new Error('The delivery worktree has changed.')
  }
  const git = (args: string[]) =>
    gitExecFileAsync(args, {
      cwd: tree.path,
      maxBuffer: 128 * 1024,
      timeout: 5000
    })
  const ref = `refs/heads/${workspace.branch}`
  const { stdout } = await git([
    'log',
    '-z',
    '--first-parent',
    '--max-count=129',
    '--format=tformat:%H%x00%(trailers:key=Orca-Task-Delivery,valueonly)',
    `${workspace.baseCommit}..${ref}`,
    '--'
  ])
  const fields = stdout.split('\0')
  const matches: string[] = []
  for (let index = 0; index + 1 < fields.length; index += 2) {
    if (oid.test(fields[index]) && fields[index + 1].trim() === turn.operationId) {
      matches.push(fields[index])
    }
  }
  if (matches.length > 1 || fields.length > 2 * 128 + 1) {
    throw new Error('The delivery commit could not be uniquely verified in the recovery window.')
  }
  if (matches.length === 1) {
    await git(['merge-base', '--is-ancestor', workspace.baseCommit, matches[0]])
    const subject = await git(['show', '-s', '--format=%s', matches[0], '--'])
      .then(({ stdout }) => stdout.trim().slice(0, 320))
      .catch(() => undefined)
    return { commit: matches[0], subject }
  }
  return undefined
}

export async function recordTaskDeliveryCommit(
  groups: BotGroupRuntime,
  groupId: string,
  operationId: string,
  isCurrent: () => boolean
): Promise<'found' | 'absent' | 'unavailable'> {
  const receiptId = `git-delivery:${operationId}`
  if (groups.store.message(receiptId)?.deliveryCommit) {
    return 'found'
  }
  const message = groups.store.operationMessage(operationId)
  const turn = message?.turns.find((item) => item.operationId === operationId)
  if (
    !message ||
    message.groupId !== groupId ||
    !turn ||
    turn.revoked ||
    !groups.store.memberOf(turn.sessionId)
  ) {
    return 'absent'
  }
  const workspace = groups.store.get(groupId).taskWorkspace
  let delivery: Awaited<ReturnType<typeof findTaskDeliveryCommit>>
  try {
    delivery = await findTaskDeliveryCommit(groups.runtime, workspace, turn)
  } catch {
    return 'unavailable'
  }
  if (!delivery || !isCurrent() || !groups.store.memberOf(turn.sessionId)) {
    return 'absent'
  }
  const { commit, subject } = delivery
  const compare =
    workspace?.kind === 'git'
      ? await groups.runtime
          .getRuntimeGitCommitCompare(`id:${workspace.workspaceId}`, commit)
          .catch(() => null)
      : null
  if (!isCurrent() || !groups.store.memberOf(turn.sessionId)) {
    return 'absent'
  }
  if (!groups.store.message(receiptId)) {
    const receipt = groups.store.append({
      id: receiptId,
      groupId,
      threadId: message.threadId,
      taskId: message.taskId,
      parentOperationId: operationId,
      rootRequestId: message.rootRequestId ?? message.id,
      rootSequence: message.rootSequence ?? message.sequence,
      author: { kind: 'bot', id: turn.botId, name: turn.botName },
      deliveryCommit: commit,
      ...(subject && { deliverySubject: subject }),
      ...(compare?.summary.status === 'ready' &&
        compare.summary.commitOid === commit && {
          deliveryFileCount: compare.summary.changedFiles,
          deliveryFiles: compare.entries.slice(0, 128).map((entry) => entry.path)
        }),
      text: `Git commit ${commit}`,
      createdAt: Date.now(),
      turns: []
    })
    groups.posted(receipt, groups.store.get(groupId).revision)
    groups.changed(groupId)
  }
  return 'found'
}
