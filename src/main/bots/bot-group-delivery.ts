import { getSystemPowerState } from '../power/system-power-lifecycle'
import { createHash } from 'node:crypto'
import {
  assertTurnActive,
  recordTurnError,
  settleFailedTaskAdmission
} from './bot-group-turn-admission'
import { readChatProject } from './bot-chat-project'
import { bindTaskRunWorkspace } from './bot-task-workspace'
import {
  claimProjectTaskRun,
  nextPendingProjectTaskRun
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
export { assertGroupQueuedMessageAllowed } from './bot-group-turn-admission'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { z } from 'zod'
import type { BotGroupMessage, BotGroupSend, BotGroupTurn } from '../../shared/bots/bot-group'
import { botGroupAudience } from '../../shared/bots/bot-group-mentions'
import { BOT_GROUP_THREAD_TITLE_MAX_LENGTH } from '../../shared/bots/bot-group-schema'
import { stripSentImagePromptMarkers } from '../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { hasAttachmentStoreReference } from './bot-attachment-images'
import { admitBotGroupMessageAttachments, botGroupMessageSummary } from './bot-group-attachments'
import { taskTurnBody, TaskRunContext } from './bot-task-turn'
import { requireStructuredHost, startBotSession } from './bot-chat-session'
import { botRunAdmission, type BotRunFields } from './bot-run-message-body'
import { requireGroupBots } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import { botGroupTurnBody } from './bot-group-turn-body'
import { deliverRemoteAsks } from './bot-group-remote'
import { remoteAsksFor } from './bot-group-remote-question'

export type SendBotGroupMessageOptions = {
  /** This host's own window sent: local dropped images are copied into the store. */
  local?: boolean
}

export async function sendBotGroupMessage(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupSend>,
  options: SendBotGroupMessageOptions = {}
): Promise<BotGroupMessage> {
  // The remote questions of a post stored by this call; a replayed send dispatches none.
  let remoteBodies: Map<string, string> | null = null
  // Original ordered refs survive the comparison even when a dropped local file was copied to an upload.
  const requestFingerprint = () =>
    createHash('sha256')
      .update(
        JSON.stringify([input.groupId, input.threadId ?? null, input.text, input.images ?? []])
      )
      .digest('hex')
  const message = await runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const existing = groups.store.message(input.messageId)
    if (existing) {
      if (
        (existing.requestFingerprint !== undefined &&
          existing.requestFingerprint !== requestFingerprint()) ||
        existing.groupId !== input.groupId ||
        existing.threadId !== input.threadId ||
        existing.text !== input.text ||
        (existing.images?.length ?? 0) !== (input.images?.length ?? 0)
      ) {
        throw new BotFailureError('groupMessageIdReused')
      }
      return existing
    }
    const group = groups.store.room(input.groupId, input.threadId)
    if (group.archived) {
      throw new Error('Restore this archived project chat before sending a message.')
    }
    if (group.revision !== input.revision) {
      throw new BotFailureError('groupChangedBeforeSend')
    }
    await readChatProject(groups.runtime, group)
    if (group.members.length === 0) {
      throw new BotFailureError('groupEmptyBeforeSend')
    }
    const bots = requireGroupBots(
      groups,
      group.members.map((member) => member.botId)
    )
    const requestedImages = input.images ?? []
    const audience = botGroupAudience(
      stripSentImagePromptMarkers(input.text, requestedImages.length),
      group,
      bots
    )
    if (requestedImages.length > 0 || hasAttachmentStoreReference(input.text)) {
      await groups.runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
    }
    const images = await admitBotGroupMessageAttachments(
      {
        store: getAgentSessionAttachmentStore(),
        local: options.local === true,
        claim: getAgentSessionAttachmentClaimer(),
        memberSessionIds: group.members.map((member) => member.sessionId)
      },
      input.text,
      requestedImages
    )
    const { turns, contexts, history, completed } = await reserveGroupTurns(
      groups,
      group,
      input.threadId,
      bots,
      audience
    )
    const remote = remoteAsksFor(
      group,
      audience,
      history,
      completed,
      { id: input.messageId, text: input.text, images },
      groups.store.get(group.id).name
    )
    const stored = groups.store.append(
      {
        ...(group.projectId && { taskId: group.id, requestFingerprint: requestFingerprint() }),
        id: input.messageId,
        groupId: group.id,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        author: { kind: 'owner' },
        text: input.text,
        ...(images.length > 0 ? { images } : {}),
        createdAt: Date.now(),
        turns,
        ...(remote ? { remoteAsks: remote.asks } : {})
      },
      contexts
    )
    groups.store.setLatest(
      group.id,
      { authorName: null, text: botGroupMessageSummary(stored), at: stored.createdAt },
      { post: stored.sequence }
    )
    if (input.threadId) {
      titleThread(groups, input.threadId, stored)
    }
    groups.posted(stored, group.revision)
    remoteBodies = remote?.bodies ?? null
    return stored
  })
  // Marks its asks in flight before any reader can see the post.
  void deliverRemoteAsks(groups, message, remoteBodies)
  groups.changed(message.groupId, !!message.taskId)
  for (const turn of message.turns) {
    void deliverTurn(groups, message, turn)
  }
  return message
}

/** A thread is named by its first post, cut to one line, unless its owner named it first. */
function titleThread(groups: BotGroupRuntime, threadId: string, message: BotGroupMessage): void {
  const group = groups.store.get(message.groupId)
  if (group.threads?.find((thread) => thread.id === threadId)?.title) {
    return
  }
  const title = botGroupMessageSummary(message).slice(0, BOT_GROUP_THREAD_TITLE_MAX_LENGTH)
  const titled = {
    ...group,
    threads: group.threads?.map((thread) =>
      thread.id === threadId ? { ...thread, title } : thread
    )
  }
  groups.store.put(titled)
  groups.named(titled)
}

/** Resolves to the sent body's fingerprint once the member's session took the turn. `run`: the
 *  automation run this post is, sent as that run like a run in any other chat. */
export async function deliverTurn(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  run?: BotRunFields
): Promise<string | undefined> {
  const context = groups.store.pendingContext(turn.operationId)
  if (
    context === null ||
    groups.deliveries.has(turn.operationId) ||
    (turn.memberSessionId && getSystemPowerState() === 'suspended')
  ) {
    return undefined
  }
  const ledger = turn.memberSessionId ? groups.runtime.getOrchestrationDb() : undefined
  const admission = ledger ? claimProjectTaskRun(ledger, turn.operationId) : undefined
  if (admission === 'blocked') {
    return undefined
  }
  let possiblySent = admission === 'owned'
  let uncertain = false
  let released = false
  groups.deliveries.add(turn.operationId)
  try {
    const host = await requireStructuredHost(groups.runtime)
    const beforeRun = () => assertTurnActive(groups, message, turn, run)
    beforeRun()
    const room = groups.store.room(message.groupId, message.threadId)
    const pending = turn.memberSessionId ? TaskRunContext.parse(JSON.parse(context)) : undefined
    if (pending && !host.deps.store.getConversation(turn.sessionId)) {
      const bot = requireGroupBots(groups, [turn.botId])[0]
      const workspace = await bindTaskRunWorkspace(
        groups,
        room.id,
        turn,
        pending.profile.readOnly === true
      )
      beforeRun()
      await startBotSession(
        groups.runtime,
        {
          ...bot,
          agent: pending.profile.agent,
          launch: pending.profile.launch,
          permissionMode: pending.profile.permissionMode
        },
        {
          sessionId: turn.sessionId,
          workspaceId: workspace.workspaceId,
          background: true
        }
      )
    }
    if (await (await host.journalReads(turn.sessionId)).operationSent(turn.operationId)) {
      return undefined
    }
    beforeRun()
    const original =
      (!pending &&
        message.mentioned &&
        message.rootRequestId &&
        groups.store.message(message.rootRequestId)) ||
      message
    const body = pending
      ? taskTurnBody(message, turn, pending, run)
      : botGroupTurnBody({
          message,
          original,
          botName: turn.botName,
          roomName: room.name,
          context,
          run
        })
    possiblySent = true
    const outcome = await sendAgentTurn({
      kind: 'structured-session',
      host,
      sessionId: turn.sessionId,
      callerKey: `bot-group:${message.threadId ?? message.groupId}:${turn.botId}`,
      turn: {
        body,
        operationId: turn.operationId,
        expectedRuntimeFence: host.deps.store.requireWritableRecord(turn.sessionId).lease
          .runtimeFence,
        delivery: 'queue',
        personsMessage: !pending || message.author.kind === 'owner' ? true : undefined,
        beforeRun,
        ...botRunAdmission(run, beforeRun, turn.sessionId, turn.operationId, body)
      }
    })
    if (outcome.kind === 'refused') {
      throw new Error(outcome.refusal.message)
    }
    return agentSessionSendBodyFingerprint(turn.sessionId, body)
  } catch (error) {
    if (ledger) {
      uncertain = await settleFailedTaskAdmission(groups, turn, possiblySent)
      released = !uncertain
    }
    recordTurnError(groups, message.id, turn.operationId, error, uncertain)
    if (!uncertain && message.taskId && message.parentOperationId) {
      const { handOffGroupMentions } = await import('./bot-group-mention-handoffs')
      await handOffGroupMentions(groups, message, turn, { full: '', saved: '' })
    }
    return undefined
  } finally {
    if (!uncertain) {
      groups.store.delivered([turn.operationId])
    }
    groups.deliveries.delete(turn.operationId)
    groups.changed(message.groupId)
    if (released) {
      resumeNextProjectTaskRun(groups, message.groupId)
    }
  }
}

export function resumeNextProjectTaskRun(groups: BotGroupRuntime, groupId: string): void {
  const op = nextPendingProjectTaskRun(groups.runtime.getOrchestrationDb(), groupId)
  const message = op ? groups.store.operationMessage(op) : null
  const turn = message?.turns.find((candidate) => candidate.operationId === op)
  if (message && turn) {
    void deliverTurn(groups, message, turn).catch((error: unknown) =>
      console.warn('[bot-groups] could not resume queued task', error)
    )
  }
}

/** At startup: a crash between reservation and native admission replays the same operation,
 *  never a fresh turn. */
export function resumePendingGroupDeliveries(groups: BotGroupRuntime, projectOnly = false): void {
  if (!groups.runtime.bots.enabled()) {
    return
  }
  for (const { message, turn } of groups.store.pending(projectOnly)) {
    void deliverTurn(groups, message, turn)
  }
}
