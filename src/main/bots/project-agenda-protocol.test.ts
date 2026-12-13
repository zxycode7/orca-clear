import { describe, expect, it } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  agendaReview,
  parseAgendaProposal,
  validateStructuredAmendment,
  validateStructuredProposal,
  validateStructuredReport,
  validateStructuredReview
} from './project-agenda-protocol'

function protocolFixture() {
  const bots = [
    makeTestBot({ id: 'lead', name: 'Claude' }),
    makeTestBot({ id: 'dev', name: 'Codex' }),
    makeTestBot({ id: 'qa', name: 'Gemini' })
  ]
  const room: BotGroup = {
    id: 'room-1',
    name: 'ClearGraph',
    hostId: 'local',
    projectId: 'proj-1',
    conversationKind: 'task',
    revision: 1,
    folder: 'home',
    folderWorkspaceId: 'home',
    createdAt: 0,
    replyMode: { kind: 'bot', botId: 'lead' },
    members: [
      {
        botId: 'lead',
        sessionId: 'sess-lead',
        profile: { agent: 'claude', soul: 'Lead', version: 1, readOnly: true }
      },
      {
        botId: 'dev',
        sessionId: 'sess-dev',
        profile: { agent: 'codex', soul: 'Dev', version: 1, readOnly: false }
      },
      {
        botId: 'qa',
        sessionId: 'sess-qa',
        profile: { agent: 'codex', soul: 'QA', version: 1, readOnly: true }
      }
    ]
  }
  return { room, bots }
}

describe('structured agenda protocol', () => {
  it('accepts structured proposals containing pipes, multiline descriptions, DAG edges, and gates', () => {
    const { room, bots } = protocolFixture()
    const plan = validateStructuredProposal(
      {
        title: 'Export CSV | UTF-8 & Quotes',
        summary: 'Line 1\nLine 2 with | pipe',
        budget: { maxAutoRepairRounds: 2, maxItemGateRetries: 3, maxTotalTurns: 12 },
        items: [
          {
            owner: 'Codex',
            task: 'Implement serializer | handle commas, quotes, and newlines\nAcross streaming rows',
            accept: 'All RFC-4180 cases pass | zero truncation',
            gates: [
              {
                id: 'tc',
                kind: 'command',
                label: 'Typecheck',
                command: 'pnpm tc:node',
                timeoutMs: 60_000,
                required: true
              }
            ]
          },
          {
            owner: 'Gemini',
            task: 'Verify exported output artifact',
            accept: 'CSV schema validates cleanly',
            after: [1],
            gates: [
              {
                id: 'out-exists',
                kind: 'file-exists',
                label: 'Output exists',
                targetPath: 'out/export.csv',
                required: true
              }
            ]
          }
        ]
      },
      room,
      bots,
      { botId: 'lead', botName: 'Claude', memberSessionId: 'sess-lead' }
    )
    expect(plan.protocolVersion).toBe(2)
    expect(plan.phase).toBe('draft')
    expect(plan.items).toHaveLength(2)
    expect(plan.items[0].task).toContain('|')
    expect(plan.items[0].gates?.[0].command).toBe('pnpm tc:node')
    expect(plan.budget?.maxTotalTurns).toBe(12)
  })

  it('rejects cyclic dependencies and unauthorized cross-item reports with diagnostic codes', () => {
    const { room, bots } = protocolFixture()
    expect(() =>
      validateStructuredProposal(
        {
          title: 'Cyclic',
          items: [
            { owner: 'Codex', task: 'A', accept: 'A', after: [2] },
            { owner: 'Gemini', task: 'B', accept: 'B', after: [1] }
          ]
        },
        room,
        bots,
        { botId: 'lead', botName: 'Claude', memberSessionId: 'sess-lead' }
      )
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_CYCLE' }))

    const plan = validateStructuredProposal(
      {
        title: 'Valid',
        items: [{ owner: 'Codex', task: 'Build', accept: 'Passes' }]
      },
      room,
      bots,
      { botId: 'lead', botName: 'Claude', memberSessionId: 'sess-lead' }
    )
    plan.phase = 'working'
    plan.items[0].dispatch = 'agenda:p1:0:0'

    // Wrong member tries to report for Codex's item
    expect(() =>
      validateStructuredReport({ item: 1, status: 'ok', summary: 'Forged report' }, plan, {
        botId: 'qa',
        memberSessionId: 'sess-qa',
        messageId: 'agenda:p1:0:0'
      })
    ).toThrowError(expect.objectContaining({ code: 'E_AGENDA_INVALID' }))

    // Valid report with multiple artifacts succeeds
    const report = validateStructuredReport(
      {
        item: 'item-1',
        status: 'ok',
        summary: 'Implemented and verified across 42 test cases.',
        artifacts: [
          { kind: 'commit', ref: '425162b' },
          { kind: 'log', ref: 'logs/test.log' }
        ]
      },
      plan,
      { botId: 'dev', memberSessionId: 'sess-dev', messageId: 'agenda:p1:0:0' }
    )
    expect(report.itemIndex).toBe(0)
    expect(report.artifacts).toHaveLength(2)
  })

  it('classifies read-only amendments vs approval-required amendments and validates reviews', () => {
    const { room, bots } = protocolFixture()
    const plan = validateStructuredProposal(
      {
        title: 'Release',
        items: [
          { owner: 'Codex', task: 'Code', accept: 'Builds' },
          { owner: 'Gemini', task: 'Audit', accept: 'Clean', after: [1] }
        ]
      },
      room,
      bots,
      { botId: 'lead', botName: 'Claude', memberSessionId: 'sess-lead' }
    )
    plan.phase = 'working'
    plan.items[0].reported = true
    plan.items[0].gateState = 'passed'

    const readOnlyAmend = validateStructuredAmendment(
      {
        planId: 'p1',
        reason: 'Add read-only doc audit',
        addItems: [{ owner: 'Gemini', task: 'Check docs', accept: 'Docs match', after: [1] }]
      },
      plan,
      room,
      bots,
      { botId: 'lead', memberSessionId: 'sess-lead' }
    )
    expect(readOnlyAmend.requiresApproval).toBe(false)

    const writeAmend = validateStructuredAmendment(
      {
        planId: 'p1',
        reason: 'Split implementation task',
        addItems: [{ owner: 'Codex', task: 'Patch edge case', accept: 'Fixed', after: [1] }],
        updateItems: [{ itemNumber: 2, after: [1, 3] }]
      },
      plan,
      room,
      bots,
      { botId: 'dev', memberSessionId: 'sess-dev' }
    )
    expect(writeAmend.requiresApproval).toBe(true)

    plan.phase = 'review'
    plan.reviewId = 'agenda:p1:0:review'
    plan.items[1].reported = true
    const review = validateStructuredReview(
      {
        planId: 'p1',
        verdict: 'repair',
        summary: 'Edge case missed in item 1',
        repairs: [
          {
            itemNumber: 1,
            category: 'blocking-defect',
            evidence: 'Null input throws unhandled exception',
            filePath: 'src/csv.ts',
            line: 42
          }
        ]
      },
      plan,
      { botId: 'lead', memberSessionId: 'sess-lead', messageId: 'agenda:p1:0:review' }
    )
    expect(review.verdict).toBe('repair')
    expect(review.repairs.get(0)).toContain('src/csv.ts:42')
  })

  it('preserves legacy Markdown proposal and review fallback parsing', () => {
    const { room, bots } = protocolFixture()
    const legacy = parseAgendaProposal(
      ['Summary', '## Agenda · Legacy Flow', '- [ ] @Codex | Build | Passes'].join('\n'),
      room,
      bots,
      {
        operationId: 'op1',
        botId: 'lead',
        botName: 'Claude',
        agent: 'claude',
        avatar: null,
        sessionId: 'run-1',
        memberSessionId: 'sess-lead'
      }
    )
    expect(legacy?.protocolVersion).toBe(1)
    expect(legacy?.items).toHaveLength(1)
    legacy!.items[0].reported = true
    expect(agendaReview('Looks solid.\n**Delivered**', legacy!)).toBe('deliver')
  })
})
