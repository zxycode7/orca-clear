import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'

export function taskDelegationAncestors(
  groups: BotGroupRuntime,
  message: BotGroupMessage
): Set<string> {
  const members = new Set<string>()
  const visited = new Set<string>()
  let op = message.parentOperationId
  while (op && !visited.has(op)) {
    visited.add(op)
    const post = groups.store.operationMessage(op)
    const parent = post?.turns.find((t) => t.operationId === op)
    if (!parent || post?.groupId !== message.groupId || post.threadId !== message.threadId) {
      break
    }
    members.add(parent.botId)
    op = post.parentOperationId
  }
  return members
}

/** Called with the group queue held. The last sibling queues one continuation on its direct parent. */
export async function reportTaskResult(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  bots: readonly Bot[]
): Promise<BotGroupMessage[]> {
  const parentId = message.parentOperationId
  const parentPost = parentId ? groups.store.operationMessage(parentId) : null
  const parent = parentPost?.turns.find((entry) => entry.operationId === parentId)
  const member = room.members.find((entry) => entry.sessionId === parent?.memberSessionId)
  const rootSequence = message.rootSequence ?? message.sequence
  if (
    !parentPost ||
    parentPost.groupId !== room.id ||
    !parent?.handedOff?.includes(turn.botId) ||
    !member ||
    !bots.some((bot) => bot.id === member.botId && !bot.paused) ||
    (member.stoppedThroughSequence ?? 0) >= rootSequence
  ) {
    return []
  }

  const reports = { ...parent.reports, [turn.botId]: message.id }
  const assigned = parent.handedOff
  const complete = assigned.every((id) => Object.hasOwn(reports, id))
  const owed = complete
    ? await reserveGroupTurns(groups, room, message.threadId, bots, [member.botId])
    : null
  const posted: BotGroupMessage[] = []
  groups.store.transaction(() => {
    const current = groups.store.message(parentPost.id)
    if (!current) {
      return
    }
    groups.store.update({
      ...current,
      turns: current.turns.map((candidate) =>
        candidate.operationId === parentId ? { ...candidate, reports } : candidate
      )
    })
    if (!owed) {
      return
    }
    const id = `task-result:${parentId}`
    if (groups.store.message(id)) {
      return
    }
    const refs = assigned.map((botId) => {
      const post = groups.store.message(reports[botId])
      const report = post?.turns.find((candidate) => candidate.botId === botId)
      return `${botId}: message ${reports[botId]}${report?.error ? ' (failed)' : !report?.reply ? ' (no final reply)' : ''}`
    })
    posted.push(
      groups.store.append(
        {
          id,
          groupId: room.id,
          taskId: room.id,
          threadId: message.threadId,
          parentOperationId: parentPost.parentOperationId,
          delegationDepth: message.delegationDepth,
          rootRequestId: message.rootRequestId ?? message.id,
          rootSequence,
          author: { kind: 'bot', id: turn.botId, name: turn.botName },
          answeredBy: { id: turn.botId, name: turn.botName },
          text: `The members you assigned have finished. Read their public replies in this conversation before continuing your task.\n${refs.join('\n')}`,
          createdAt: Date.now(),
          turns: owed.turns
        },
        owed.contexts
      )
    )
  })
  return posted
}
