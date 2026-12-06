import {
  markProjectTaskRunUnverified,
  settleProjectTaskRun
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { requireStructuredHost } from './bot-structured-host'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import {
  isBotGroupMemberSession,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { BotGroupRuntime } from './bot-group-runtime'
import { assertBotRunWanted, type BotRunFields } from './bot-run-message-body'

export function assertGroupQueuedMessageAllowed(
  groups: BotGroupRuntime,
  sessionId: string,
  operationId: string
): void {
  if (!isBotGroupMemberSession(sessionId)) {
    return
  }
  const message = groups.store.operationMessage(operationId)
  const turn = message?.turns.find(
    (turn) => turn.operationId === operationId && turn.sessionId === sessionId
  )
  if (!message || !turn) {
    throw new BotFailureError('groupRequestUnverifiable')
  }
  try {
    assertTurnActive(groups, message, turn)
  } catch (error) {
    recordTurnError(groups, message.id, operationId, error)
    groups.changed(message.groupId)
    throw error
  }
}

export function assertTurnActive(
  groups: BotGroupRuntime,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  run?: BotRunFields
): void {
  assertBotRunWanted(run)
  const group = groups.store.room(message.groupId, message.threadId)
  if (message.agendaStep) {
    const plan = groups.store.message(message.agendaStep.plan)?.agenda
    const i = message.agendaStep.item
    if (
      group.archived ||
      (i === undefined
        ? plan?.phase !== 'review' || plan.reviewId !== message.id
        : plan?.phase !== 'working' || plan.items[i]?.dispatch !== message.id)
    ) {
      throw new BotFailureError('groupTurnInactive')
    }
  }
  if (
    !group.members.some(
      (member) =>
        member.sessionId === (turn.memberSessionId ?? turn.sessionId) &&
        (member.stoppedThroughSequence ?? 0) < (message.rootSequence ?? message.sequence)
    )
  ) {
    throw new BotFailureError('groupTurnInactive')
  }
  const bot = groups.runtime.bots.list().find((bot) => bot.id === turn.botId)
  if (!bot || bot.paused || !groups.runtime.bots.enabled()) {
    throw new BotFailureError('groupBotUnavailable')
  }
}

export function recordTurnError(
  groups: BotGroupRuntime,
  messageId: string,
  operationId: string,
  error: unknown,
  uncertain = false
): void {
  const reason = uncertain ? new BotFailureError('groupRunUnverified') : error
  const current = groups.store.message(messageId)
  if (current) {
    groups.store.update({
      ...current,
      turns: current.turns.map((item) =>
        item.operationId === operationId
          ? {
              ...item,
              error: reason instanceof Error ? reason.message : String(reason),
              failure: reason instanceof BotFailureError ? reason.data.botFailure : undefined
            }
          : item
      )
    })
  }
}

/** Hold the writer whenever the provider could have started the operation. */
export async function settleFailedTaskAdmission(
  groups: BotGroupRuntime,
  turn: BotGroupTurn,
  possiblySent: boolean
): Promise<boolean> {
  const db = groups.runtime.getOrchestrationDb()
  const answer = possiblySent
    ? await requireStructuredHost(groups.runtime)
        .then((host) => host.sendAnswer(turn.sessionId, turn.operationId))
        .catch(() => undefined)
    : undefined
  if (
    possiblySent &&
    !['absent', 'withdrawn', 'refused', 'rejected'].includes(answer?.kind ?? '')
  ) {
    markProjectTaskRunUnverified(db, turn.operationId)
    return true
  }
  settleProjectTaskRun(db, turn.operationId)
  return false
}
