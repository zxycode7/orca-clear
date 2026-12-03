import type { Bot } from '../bot-types'
import type { BotGroupActiveSession } from './bot-group-transcript'
import type { BotGroup, BotGroupTurn } from './bot-group-schema'
import { botGroupRoomRowTurns, type BotGroupRoomRow } from './bot-group-room-order'

export type BotGroupSessionReaderRef = Pick<BotGroupTurn, 'botId' | 'sessionId' | 'agent'> & {
  memberSessionId: string
  operationIds: string[]
  canAct: boolean
}

/** A project turn has its own provider session; approvals belong to it while its membership is current. */
export function botGroupSessionReaders(
  group: Pick<BotGroup, 'members' | 'projectId'> | undefined,
  botsOnHost: readonly Pick<Bot, 'id' | 'agent'>[],
  timeline: readonly BotGroupRoomRow[],
  activeSessions: readonly BotGroupActiveSession[] = []
): BotGroupSessionReaderRef[] {
  if (!group) {
    return []
  }
  const readers = new Map<string, BotGroupSessionReaderRef>()
  const memberships = new Map(group.members.map((member) => [member.botId, member.sessionId]))
  if (!group.projectId) {
    for (const member of group.members) {
      const bot = botsOnHost.find((item) => item.id === member.botId)
      if (bot) {
        readers.set(member.sessionId, {
          botId: bot.id,
          memberSessionId: member.sessionId,
          sessionId: member.sessionId,
          agent: bot.agent,
          operationIds: [],
          canAct: true
        })
      }
    }
  }
  for (const row of timeline) {
    for (const turn of botGroupRoomRowTurns(row)) {
      if (turn.revoked || turn.frozenItems || turn.error !== undefined) {
        continue
      }
      const previous = readers.get(turn.sessionId)
      if (previous) {
        previous.operationIds.push(turn.operationId)
        continue
      }
      const memberSessionId = turn.memberSessionId ?? turn.sessionId
      readers.set(turn.sessionId, {
        botId: turn.botId,
        memberSessionId,
        sessionId: turn.sessionId,
        agent: turn.agent,
        operationIds: [turn.operationId],
        canAct: memberships.get(turn.botId) === memberSessionId
      })
    }
  }
  for (const active of activeSessions) {
    if (
      memberships.get(active.botId) === active.memberSessionId &&
      !readers.has(active.sessionId)
    ) {
      readers.set(active.sessionId, {
        botId: active.botId,
        memberSessionId: active.memberSessionId,
        sessionId: active.sessionId,
        agent: active.agent,
        operationIds: [active.operationId],
        canAct: true
      })
    }
  }
  return [...readers.values()]
}
