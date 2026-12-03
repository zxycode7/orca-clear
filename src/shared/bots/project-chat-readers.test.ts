import { expect, it } from 'vitest'
import { botGroupSessionReaders } from './project-chat-readers'
import type { BotGroupTurn } from './bot-group-schema'

it('offers approvals only for runs of the current membership after the same bot rejoins', () => {
  const turn: BotGroupTurn = {
    botId: 'developer',
    botName: 'Developer',
    avatar: null,
    agent: 'codex',
    sessionId: 'old-run',
    memberSessionId: 'before-removal',
    operationId: 'old-operation'
  }
  const readers = botGroupSessionReaders(
    {
      projectId: 'orders',
      members: [{ botId: 'developer', sessionId: 'after-rejoining' }]
    },
    [{ id: 'developer', agent: 'codex' }],
    [
      { kind: 'turn', atWake: false, turn },
      {
        kind: 'turn',
        atWake: false,
        turn: {
          ...turn,
          sessionId: 'new-run',
          memberSessionId: 'after-rejoining',
          operationId: 'new-operation'
        }
      }
    ]
  )
  expect(readers.map((reader) => [reader.sessionId, reader.canAct])).toEqual([
    ['old-run', false],
    ['new-run', true]
  ])
})

it('represents a live approval outside the page without reactivating a retired membership', () => {
  const current = {
    botId: 'planner',
    memberSessionId: 'member-current',
    sessionId: 'pending-question',
    operationId: 'op-question',
    agent: 'codex' as const
  }
  const active = botGroupSessionReaders(
    { projectId: 'orders', members: [{ botId: 'planner', sessionId: 'member-current' }] },
    [],
    [],
    [{ ...current, memberSessionId: 'retired', sessionId: 'stale' }, current]
  )
  expect(
    active.map(({ sessionId, operationIds, canAct }) => ({ sessionId, operationIds, canAct }))
  ).toEqual([{ sessionId: 'pending-question', operationIds: ['op-question'], canAct: true }])
})
