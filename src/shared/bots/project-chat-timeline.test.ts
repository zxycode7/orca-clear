import { botGroupPeerLine } from './bot-group-peer-line'
import { expect, it } from 'vitest'
import { botGroupRoomTimeline } from './bot-group-room-order'
import type { BotGroupMessage, BotGroupTurn } from './bot-group'

it('keeps a late worker reply after a follow-up that another member already answered', () => {
  const turn: BotGroupTurn = {
    operationId: 'build',
    botId: 'builder',
    botName: 'Builder',
    avatar: null,
    agent: 'codex',
    sessionId: 's1',
    replyAt: 40
  }
  const first: BotGroupMessage = {
    id: 'assign',
    groupId: 'room',
    taskId: 'room',
    createdAt: 10,
    sequence: 1,
    author: { kind: 'bot', id: 'planner', name: 'Planner' },
    requester: { id: 'planner', name: 'Planner' },
    parentOperationId: 'plan',
    text: 'Build',
    turns: [turn]
  }
  const second: BotGroupMessage = {
    ...first,
    id: 'progress',
    createdAt: 20,
    sequence: 2,
    text: 'Progress?',
    turns: [{ ...turn, operationId: 'answer', sessionId: 's2', replyAt: 30 }]
  }
  const rows = botGroupRoomTimeline([first, second])
  expect(rows.map((row) => (row.kind === 'post' ? row.message.id : row.turn.operationId))).toEqual([
    'assign',
    'progress',
    'answer',
    'build'
  ])
  const assigned = rows[0]
  expect(
    assigned.kind === 'post' && botGroupPeerLine(assigned.sourceMessage ?? assigned.message)
  ).toEqual({ kind: 'assigned', from: 'Planner', to: 'Builder' })
  expect(rows.flatMap((row) => (row.kind === 'post' ? row.message.turns : []))).toEqual([])
})
