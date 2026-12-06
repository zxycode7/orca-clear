import { getSystemPowerState } from '../power/system-power-lifecycle'
import {
  assertTurnActive,
  recordTurnError,
  settleFailedTaskAdmission
} from './bot-group-turn-admission'
import { bindTaskRunWorkspace } from './bot-task-workspace'
import {
  claimProjectTaskRun,
  nextPendingProjectTaskRun
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
export { assertGroupQueuedMessageAllowed } from './bot-group-turn-admission'
import type { BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { sendAgentTurn } from '../runtime/orchestration/turn-delivery/send-agent-turn'
import { agentSessionSendBodyFingerprint } from '../../shared/agent-session/requests/structured-agent-session-send-mutation'
import { taskTurnBody, TaskRunContext } from './bot-task-turn'
import { requireStructuredHost, startBotSession } from './bot-chat-session'
import { botRunAdmission, type BotRunFields } from './bot-run-message-body'
import { requireGroupBots } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'
import { botGroupTurnBody } from './bot-group-turn-body'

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
    if (!uncertain && message.taskId && (message.agendaStep || message.parentOperationId)) {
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
