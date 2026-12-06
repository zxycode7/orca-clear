import { groupedBy } from '../collections/grouped-by'
import type { BotGroupMessage, BotGroupPostedReply, BotGroupTurn } from './bot-group-schema'

type Line = Pick<BotGroupMessage, 'id' | 'sequence' | 'rootRequestId' | 'rootSequence'>

/** A room page in reading order: every line that continues a person's post (peer mail, @Name
 *  hand-offs, the paused line) follows that post, in stored order. Lines whose post is on an
 *  earlier page lead the page, one post's lines together, oldest post first. */
export function botGroupRoomOrder<T extends Line>(messages: readonly T[]): T[] {
  const rootOf = (line: T) =>
    line.rootRequestId !== undefined && line.rootRequestId !== line.id ? line.rootRequestId : null
  const loaded = new Set(messages.map((line) => line.id))
  const continuing = groupedBy(
    messages.filter((line) => rootOf(line) !== null),
    (line) => rootOf(line) ?? ''
  )
  const earlier = [...continuing]
    .filter(([root]) => !loaded.has(root))
    .sort(
      ([, left], [, right]) =>
        (left[0]?.rootSequence ?? left[0]?.sequence ?? 0) -
        (right[0]?.rootSequence ?? right[0]?.sequence ?? 0)
    )
    .flatMap(([, lines]) => lines)
  return [
    ...earlier,
    ...messages.flatMap((line) =>
      rootOf(line) === null ? [line, ...(continuing.get(line.id) ?? [])] : []
    )
  ]
}

export type BotGroupRoomRow =
  | { kind: 'post'; message: BotGroupMessage; sourceMessage?: BotGroupMessage }
  | { kind: 'turn'; turn: BotGroupTurn; atWake: boolean }

export function botGroupRoomRowTurns(row: BotGroupRoomRow): readonly BotGroupTurn[] {
  return row.kind === 'turn' ? [row.turn] : row.message.turns
}

export function botGroupPostedReply(message: BotGroupMessage): BotGroupPostedReply | null {
  const order = message.postedReply
  const turn = order && message.turns.find(({ operationId }) => operationId === order.operationId)
  return order && turn ? { order: { after: order.after, reply: order.reply }, turn } : null
}

/** Keep requests grouped, then insert finished mail replies at their own posting position. */
export function botGroupRoomTimeline(
  messages: readonly BotGroupMessage[],
  replies: readonly BotGroupPostedReply[] = []
): BotGroupRoomRow[] {
  const posted = new Map(replies.map((reply) => [reply.turn.operationId, reply]))
  const loaded = new Set(messages.map(({ sequence }) => sequence))
  for (const message of messages) {
    const reply = botGroupPostedReply(message)
    if (reply) {
      posted.set(reply.turn.operationId, reply)
    }
  }
  const conversation = messages.some((message) => message.taskId)
  if (conversation) {
    // Legacy and multi-recipient posts can have a completion time without a separate posting receipt.
    const missing = messages
      .flatMap((message) =>
        message.turns.flatMap((turn) =>
          turn.replyAt !== undefined && !posted.has(turn.operationId)
            ? [{ turn, at: turn.replyAt, wake: message.sequence }]
            : []
        )
      )
      .sort((a, b) => a.at - b.at)
    if (missing.length) {
      const byTime = messages.toSorted((a, b) => a.createdAt - b.createdAt)
      let index = 0
      let after = 0
      for (const event of missing) {
        while (index < byTime.length && byTime[index].createdAt < event.at) {
          after = Math.max(after, byTime[index].sequence)
          index++
        }
        posted.set(event.turn.operationId, {
          turn: event.turn,
          order: { after: Math.max(after, event.wake), reply: event.at }
        })
      }
    }
  }
  const placed = [...posted.values()]
    .filter(({ order }) => loaded.has(order.after))
    .sort((a, b) => a.order.after - b.order.after || a.order.reply - b.order.reply)
  const rows: BotGroupRoomRow[] = []
  let next = 0
  for (const message of conversation ? messages : botGroupRoomOrder(messages)) {
    if (
      conversation ||
      message.rootRequestId === undefined ||
      message.rootRequestId === message.id
    ) {
      for (; next < placed.length && placed[next].order.after < message.sequence; next += 1) {
        rows.push({ kind: 'turn', turn: placed[next].turn, atWake: false })
      }
    }
    const inline = message.turns.filter((turn) => !posted.has(turn.operationId))
    rows.push({
      kind: 'post',
      ...((message.requester || message.answeredBy) && { sourceMessage: message }),
      message:
        message.mailFollowUp || inline.length !== message.turns.length
          ? { ...message, turns: message.mailFollowUp ? [] : inline }
          : message
    })
    if (message.mailFollowUp) {
      for (const turn of inline) {
        rows.push({ kind: 'turn', turn, atWake: true })
      }
    }
  }
  for (; next < placed.length; next += 1) {
    rows.push({ kind: 'turn', turn: placed[next].turn, atWake: false })
  }
  return rows
}
