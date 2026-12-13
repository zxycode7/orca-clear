import { describe, expect, it } from 'vitest'
import type { BotGroup } from './bot-group'
import { makeTestBot } from './bot.test-fixture'
import type { ProjectAgendaItem } from './project-agenda'
import {
  resolveEligibleAgendaMember,
  validateAgendaAmendmentGraph,
  validateAgendaDependencyGraph,
  validateVerificationGates
} from './project-agenda-graph-validation'

function testRoom(): { room: BotGroup; bots: ReturnType<typeof makeTestBot>[] } {
  const bots = [
    makeTestBot({ id: 'lead-1', name: 'Claude' }),
    makeTestBot({ id: 'dev-1', name: 'Codex' }),
    makeTestBot({ id: 'paused-1', name: 'PausedBot', paused: true })
  ]
  const room: BotGroup = {
    id: 'room-1',
    name: 'Build',
    hostId: 'local',
    projectId: 'proj-1',
    conversationKind: 'task',
    revision: 1,
    folder: 'home',
    folderWorkspaceId: 'home',
    createdAt: 0,
    replyMode: { kind: 'bot', botId: 'lead-1' },
    members: [
      {
        botId: 'lead-1',
        sessionId: 'sess-lead',
        profile: { agent: 'claude', soul: 'Lead', version: 1 }
      },
      {
        botId: 'dev-1',
        sessionId: 'sess-dev',
        profile: { agent: 'codex', soul: 'Dev', version: 1 }
      },
      {
        botId: 'paused-1',
        sessionId: 'sess-paused',
        profile: { agent: 'codex', soul: 'Paused', version: 1 }
      }
    ]
  }
  return { room, bots }
}

describe('validateAgendaDependencyGraph', () => {
  it('accepts arbitrary non-monotonic numbering after mid-flight mutation when acyclic', () => {
    // #2 depends on #5, #5 depends on #1, #3 depends on #2 and #4
    const order = validateAgendaDependencyGraph([
      { id: 'item-1' },
      { id: 'item-2', after: [5] },
      { id: 'item-3', after: [2, 4] },
      { id: 'item-4', after: [1] },
      { id: 'item-5', after: [1] }
    ])
    expect(order.indexOf(1)).toBeLessThan(order.indexOf(5))
    expect(order.indexOf(5)).toBeLessThan(order.indexOf(2))
    expect(order.indexOf(2)).toBeLessThan(order.indexOf(3))
    expect(order.indexOf(4)).toBeLessThan(order.indexOf(3))
  })

  it('rejects self-dependencies and multi-node cycles with E_AGENDA_CYCLE', () => {
    expect(() => validateAgendaDependencyGraph([{ after: [1] }])).toThrowError(
      expect.objectContaining({ code: 'E_AGENDA_CYCLE' })
    )
    expect(() =>
      validateAgendaDependencyGraph([{ after: [3] }, { after: [1] }, { after: [2] }])
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_CYCLE' }))
  })

  it('rejects out-of-range and duplicate dependencies with E_AGENDA_INVALID', () => {
    expect(() => validateAgendaDependencyGraph([{}, { after: [3] }])).toThrowError(
      expect.objectContaining({ code: 'E_AGENDA_INVALID' })
    )
    expect(() => validateAgendaDependencyGraph([{}, { after: [1, 1] }])).toThrowError(
      expect.objectContaining({ code: 'E_AGENDA_INVALID' })
    )
  })
})

describe('validateAgendaAmendmentGraph', () => {
  const owner = { id: 'dev-1', name: 'Codex', session: 'sess-dev' }
  const baseItems: ProjectAgendaItem[] = [
    { id: 'item-1', owner, task: 'Step 1', accept: 'Done 1', reported: true, gateState: 'passed' },
    { id: 'item-2', owner, task: 'Step 2', accept: 'Done 2', after: [1], dispatch: 'msg-2' },
    { id: 'item-3', owner, task: 'Step 3', accept: 'Done 3', after: [2] }
  ]

  it('allows adding a node and re-wiring an unexecuted node to depend on the newly added node', () => {
    const order = validateAgendaAmendmentGraph(
      baseItems,
      [{ owner, task: 'Split task', accept: 'Verified', after: [2] }],
      [{ itemNumber: 3, after: [4] }]
    )
    expect(order).toEqual([1, 2, 4, 3])
  })

  it('forbids mutating completed or in-flight nodes', () => {
    expect(() =>
      validateAgendaAmendmentGraph(baseItems, [], [{ itemNumber: 1, task: 'Tamper' }])
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_INVALID' }))
    expect(() =>
      validateAgendaAmendmentGraph(baseItems, [], [{ itemNumber: 2, task: 'Tamper in-flight' }])
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_INVALID' }))
  })

  it('detects cycles introduced by mid-flight amendment', () => {
    expect(() =>
      validateAgendaAmendmentGraph(
        baseItems,
        [{ owner, task: 'New node', accept: 'Done', after: [3] }],
        [{ itemNumber: 3, after: [4] }]
      )
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_CYCLE' }))
  })
})

describe('resolveEligibleAgendaMember & validateVerificationGates', () => {
  it('resolves active room members by name or id and rejects paused or missing members', () => {
    const { room, bots } = testRoom()
    expect(resolveEligibleAgendaMember('Codex', room, bots).participant).toEqual({
      id: 'dev-1',
      name: 'Codex',
      session: 'sess-dev'
    })
    expect(resolveEligibleAgendaMember('lead-1', room, bots).participant.name).toBe('Claude')
    expect(() => resolveEligibleAgendaMember('PausedBot', room, bots)).toThrowError(
      expect.objectContaining({ code: 'E_AGENDA_INVALID' })
    )
    expect(() => resolveEligibleAgendaMember('Ghost', room, bots)).toThrowError(
      expect.objectContaining({ code: 'E_AGENDA_INVALID' })
    )
  })

  it('rejects duplicate gate ids, missing fields, and path traversal in gate paths', () => {
    expect(() =>
      validateVerificationGates(
        [
          {
            id: 'g1',
            kind: 'command',
            label: 'A',
            command: 'echo 1',
            timeoutMs: 5000,
            required: true
          },
          {
            id: 'g1',
            kind: 'command',
            label: 'B',
            command: 'echo 2',
            timeoutMs: 5000,
            required: true
          }
        ],
        'item #1'
      )
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_INVALID' }))

    expect(() =>
      validateVerificationGates(
        [
          {
            id: 'escape',
            kind: 'file-exists',
            label: 'Escape',
            targetPath: '../secret.txt',
            timeoutMs: 5000,
            required: true
          }
        ],
        'item #1'
      )
    ).toThrowError(expect.objectContaining({ code: 'E_WORKSPACE_BOUNDARY' }))
  })
})
