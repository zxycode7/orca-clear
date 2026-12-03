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
  const current = groups.store.message(messageId)
  if (current) {
    groups.store.update({
      ...current,
      turns: current.turns.map((item) =>
        item.operationId === operationId
          ? {
              ...item,
              error: uncertain
                ? 'The host could not verify the outcome. Further writes wait for reconciliation.'
                : error instanceof Error
                  ? error.message
                  : String(error),
              ...(!uncertain && error instanceof BotFailureError
                ? { failure: error.data.botFailure }
                : {})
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
