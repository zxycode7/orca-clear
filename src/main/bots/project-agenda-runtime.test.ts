import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotGroupRuntime } from './bot-group-runtime'
import { TaskRunContext, taskTurnBody } from './bot-task-turn'
import { roomAgendas } from './room-agendas'
import {
  approveAgenda,
  approveAgendaAmendment,
  finishAgendaTurn,
  proposeAgendaAmendment,
  reconcileInterruptedAgendaGates,
  rejectAgendaAmendment,
  submitStructuredAgendaProposal,
  submitStructuredAgendaReport,
  submitStructuredAgendaReview
} from './project-agenda-runtime'

function agendaFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-agenda-'))
  const file = join(dir, 'room.db')
  let db = new OrchestrationDb(file)
  const bots = ['Gemini', 'DeepSeek'].map((name) => makeTestBot({ id: name, name }))
  const room: BotGroup = {
    id: 'room',
    name: 'Delivery',
    hostId: 'local',
    projectId: 'project',
    conversationKind: 'task',
    revision: 1,
    folder: 'home',
    folderWorkspaceId: 'home',
    createdAt: 0,
    replyMode: { kind: 'bot', botId: 'Gemini' },
    members: bots.map((b) => ({
      botId: b.id,
      sessionId: b.id,
      profile: { agent: 'codex', soul: b.name, version: 1 }
    }))
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: agenda persistence only needs the real orchestration database.
  const open = () => new BotGroupRuntime({ getOrchestrationDb: () => db } as OrcaRuntimeService)
  const groups = open()
  groups.store.put(room)
  const source = groups.store.append({
    id: 'start',
    groupId: 'room',
    taskId: 'room',
    text: 'Export orders',
    author: { kind: 'owner' },
    createdAt: 1,
    turns: [
      {
        operationId: 'op',
        botId: 'Gemini',
        botName: 'Gemini',
        agent: 'codex',
        avatar: null,
        memberSessionId: 'Gemini',
        sessionId: 'run'
      }
    ]
  })
  return {
    bots,
    room,
    source,
    groups,
    restart() {
      db.close()
      db = new OrchestrationDb(file)
      return open()
    },
    dispose() {
      db.close()
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

it('collects twenty distinct assignments across restart, reviews once and bounds repairs to their original owners', async () => {
  const fixture = agendaFixture()
  const { bots, room, source } = fixture
  let groups = fixture.groups
  const confirmation = { ...source, id: 'confirm', turns: [] }
  const finish = (post: BotGroupMessage, reply: string) =>
    finishAgendaTurn(groups, room, post, post.turns[0], reply, bots)
  try {
    await finish(
      source,
      [
        '## Agenda · Export orders',
        ...Array.from(
          { length: 20 },
          (_, i) => `- [ ] @DeepSeek | Export field ${i + 1} | Field round-trips`
        )
      ].join('\n')
    )
    expect(groups.store.pending()).toEqual([])
    await expect(
      approveAgenda(groups, room, bots, 'other-thread', 'start', confirmation)
    ).rejects.toThrow()
    const { posted } = await approveAgenda(groups, room, bots, undefined, 'start', confirmation)
    expect(posted).toHaveLength(20)
    await expect(
      approveAgenda(groups, room, bots, undefined, 'start', confirmation)
    ).rejects.toThrow()
    for (const receipt of posted.slice(0, 19)) {
      expect(await finish(receipt, '@Gemini please review')).toEqual([])
    }
    groups = fixture.restart()
    const [review] = (await finish(posted[19], '@Gemini please review')) ?? []
    expect(review.turns.map((t) => t.botId)).toEqual(['Gemini'])
    expect(await finish(posted[19], 'replay')).toEqual([])
    const [repair] =
      (await finish(review, '- [!] #7 | 需求未满足 | Field 7 is lost on import')) ?? []
    expect(repair.agendaStep).toEqual({ plan: 'start', item: 6 })
    expect(repair.turns[0].botId).toBe('DeepSeek')
    const [finalReview] = (await finish(repair, 'Field now round-trips; @Gemini')) ?? []
    expect(await finish(finalReview, '- [!] #8 | blocking-defect | Another defect')).toEqual([])
    expect(roomAgendas(groups, 'room')[0].agenda.phase).toBe('decision')
    expect(roomAgendas(groups, 'room', 'other-thread')).toEqual([])
  } finally {
    fixture.dispose()
  }
})

it.each([true, false])(
  'releases dependent assignments only after successful prerequisites across restart (success=%s)',
  async (success) => {
    const fixture = agendaFixture()
    const { bots, room, source } = fixture
    let groups = fixture.groups
    const finish = (post: BotGroupMessage, reply: string) =>
      finishAgendaTurn(groups, room, post, post.turns[0], reply, bots)
    try {
      const rows = [
        '## 日程 · Export',
        '- [ ] @DeepSeek | Header | UTF-8',
        '- [ ] @Gemini | Rows | Newlines preserved',
        '- [ ] @DeepSeek | Combine | Imports correctly | after #1,#2'
      ]
      for (const edge of ['#3', '#4', '#0', '#1,#1']) {
        await finish(source, rows.join('\n').replace('#1,#2', edge))
        expect(roomAgendas(groups, 'room')).toEqual([])
      }
      await finish(source, rows.join('\n'))
      const confirmation = { ...source, id: 'approve', turns: [] }
      const { posted } = await approveAgenda(groups, room, bots, undefined, source.id, confirmation)
      expect(posted.map((p) => p.agendaStep?.item)).toEqual([0, 1])
      await finish(posted[1], 'Newlines verified')
      groups = fixture.restart()
      const next = await finish(posted[0], success ? 'Header verified' : '')
      if (!success) {
        expect(next).toEqual([])
        expect(roomAgendas(groups, 'room')[0].agenda.decisionReason).toBe('dependency')
        return
      }
      expect(next?.map((p) => p.agendaStep?.item)).toEqual([2])
      expect(next![0].text).toContain('Newlines verified')
      expect(await finish(posted[0], 'duplicate')).toEqual([])
      const review = await finish(next![0], 'Parser accepted all rows')
      expect(JSON.parse(review![0].text).items[2].outcome).toBe('Parser accepted all rows')
      await finish(review![0], 'Verified imports.\n**Delivered**')
      expect(roomAgendas(groups, 'room')[0].agenda.phase).toBe('delivered')
    } finally {
      fixture.dispose()
    }
  }
)

it('runs frozen verification gates, auto-repairs with exact log context, releases downstream only on pass, and delivers via structured review', async () => {
  const fixture = agendaFixture()
  const { bots, room, source } = fixture
  let groups = fixture.groups
  const workspace = mkdtempSync(join(tmpdir(), 'orca-agenda-ws-'))
  const artifacts = mkdtempSync(join(tmpdir(), 'orca-agenda-art-'))
  const gateOpts = { workspacePath: workspace, artifactBaseDir: artifacts }
  try {
    submitStructuredAgendaProposal(groups, room, bots, source, source.turns[0], {
      title: 'Export CSV | Strict Gates',
      summary: 'Build serializer and run check',
      budget: { maxAutoRepairRounds: 2, maxItemGateRetries: 2, maxTotalTurns: 10 },
      items: [
        {
          owner: 'DeepSeek',
          task: 'Create marker file ok.txt',
          accept: 'ok.txt exists and command gate exits 0',
          gates: [
            {
              id: 'check-ok',
              kind: 'command',
              label: 'Check ok.txt',
              command: 'test -f ok.txt',
              timeoutMs: 10_000,
              required: true
            },
            {
              id: 'disabled-by-user',
              kind: 'command',
              label: 'Skip me',
              command: 'exit 99',
              timeoutMs: 10_000,
              required: true
            }
          ]
        },
        {
          owner: 'Gemini',
          task: 'Verify output artifact',
          accept: 'Artifact confirmed',
          after: [1]
        }
      ]
    })

    // Survive restart before turn settlement consumes staged proposal
    groups = fixture.restart()
    await finishAgendaTurn(groups, room, source, source.turns[0], 'Draft staged.', bots, gateOpts)
    const draft = roomAgendas(groups, 'room')[0].agenda
    expect(draft.protocolVersion).toBe(2)
    expect(draft.phase).toBe('draft')

    const confirmation = { ...source, id: 'confirm-v2', turns: [] }
    const { posted } = await approveAgenda(groups, room, bots, undefined, source.id, confirmation, {
      gateOverrides: [{ itemNumber: 1, disabledGateIds: ['disabled-by-user'] }]
    })
    expect(posted).toHaveLength(1)
    expect(posted[0].agendaStep).toEqual({ plan: source.id, item: 0 })

    // First report fails command gate because ok.txt is missing -> triggers targeted auto-repair
    submitStructuredAgendaReport(groups, room, posted[0], posted[0].turns[0], {
      item: 1,
      status: 'ok',
      summary: 'Implemented serializer (forgot ok.txt)',
      artifacts: [{ kind: 'commit', ref: '425162b' }]
    })
    const autoRepair = await finishAgendaTurn(
      groups,
      room,
      posted[0],
      posted[0].turns[0],
      'Done first try',
      bots,
      gateOpts
    )
    expect(autoRepair).toHaveLength(1)
    expect(autoRepair![0].agendaStep).toEqual({ plan: source.id, item: 0 })
    expect(autoRepair![0].turns[0].botId).toBe('DeepSeek')

    // Verify gateRepair context and exact log path are injected into taskTurnBody
    const repairCtx = TaskRunContext.parse(
      JSON.parse(groups.store.pendingContext(autoRepair![0].turns[0].operationId)!)
    )
    expect(repairCtx.gateRepair?.attempt).toBe(1)
    expect(repairCtx.gateRepair?.failures[0].gateId).toBe('check-ok')
    expect(repairCtx.gateRepair?.failures[0].logPath).toContain('agenda-artifacts')
    const repairBody = taskTurnBody(autoRepair![0], autoRepair![0].turns[0], repairCtx)
    const repairText = repairBody.blocks[0]?.type === 'text' ? repairBody.blocks[0].text : ''
    expect(repairText).toContain('Gate auto-repair (retry 1 of 2)')
    expect(repairText).toContain(repairCtx.gateRepair!.failures[0].logPath!)
    expect(repairText).not.toContain('MEMORY.md')

    // Downstream item #2 must NOT have been dispatched yet
    const midPlan = roomAgendas(groups, 'room')[0].agenda
    expect(midPlan.items[0].reported).toBe(false)
    expect(midPlan.items[0].gateRetries).toBe(1)
    expect(midPlan.items[1].dispatch).toBeUndefined()

    // Fix root cause in workspace and resubmit structured report -> gate passes -> item #2 dispatched!
    writeFileSync(join(workspace, 'ok.txt'), 'verified\n', 'utf8')
    submitStructuredAgendaReport(groups, room, autoRepair![0], autoRepair![0].turns[0], {
      item: 1,
      status: 'ok',
      summary: 'Added ok.txt and verified locally.',
      artifacts: [
        { kind: 'commit', ref: '9a8b7c6' },
        { kind: 'file', ref: 'ok.txt' }
      ]
    })
    const downstream = await finishAgendaTurn(
      groups,
      room,
      autoRepair![0],
      autoRepair![0].turns[0],
      'Fixed',
      bots,
      gateOpts
    )
    expect(downstream).toHaveLength(1)
    expect(downstream![0].agendaStep).toEqual({ plan: source.id, item: 1 })
    expect(downstream![0].text).toContain('Added ok.txt and verified locally.')
    expect(downstream![0].text).toContain('9a8b7c6')

    const afterItem1 = roomAgendas(groups, 'room')[0].agenda
    expect(afterItem1.items[0].gateState).toBe('passed')
    expect(afterItem1.items[0].gateReceipts?.filter((r) => r.gateId === 'check-ok')).toHaveLength(2)

    // Complete item #2 -> enters lead review -> structured review delivers
    submitStructuredAgendaReport(groups, room, downstream![0], downstream![0].turns[0], {
      item: 2,
      status: 'ok',
      summary: 'Verified ok.txt artifact.'
    })
    const reviewPosts = await finishAgendaTurn(
      groups,
      room,
      downstream![0],
      downstream![0].turns[0],
      'Verified',
      bots,
      gateOpts
    )
    expect(reviewPosts).toHaveLength(1)
    expect(reviewPosts![0].agendaStep).toEqual({ plan: source.id, item: undefined })

    submitStructuredAgendaReview(groups, room, reviewPosts![0], reviewPosts![0].turns[0], {
      planId: source.id,
      verdict: 'deliver',
      summary: 'All required gates passed and artifacts verified.'
    })
    await finishAgendaTurn(
      groups,
      room,
      reviewPosts![0],
      reviewPosts![0].turns[0],
      'Delivered cleanly.',
      bots,
      gateOpts
    )
    expect(roomAgendas(groups, 'room')[0].agenda.phase).toBe('delivered')
  } finally {
    rmSync(workspace, { recursive: true, force: true })
    rmSync(artifacts, { recursive: true, force: true })
    fixture.dispose()
  }
})

it('transitions to decision with gate-failed when required gate retries are exhausted', async () => {
  const fixture = agendaFixture()
  const { bots, room, source } = fixture
  const { groups } = fixture
  const workspace = mkdtempSync(join(tmpdir(), 'orca-agenda-exhaust-'))
  const artifacts = mkdtempSync(join(tmpdir(), 'orca-agenda-art-'))
  const gateOpts = { workspacePath: workspace, artifactBaseDir: artifacts }
  try {
    submitStructuredAgendaProposal(groups, room, bots, source, source.turns[0], {
      title: 'Exhaust retries',
      budget: { maxItemGateRetries: 1 },
      items: [
        {
          owner: 'DeepSeek',
          task: 'Make tests pass',
          accept: 'exit 0',
          gates: [
            {
              id: 'always-fail',
              kind: 'command',
              label: 'Failing test',
              command: 'exit 2',
              timeoutMs: 10_000,
              required: true
            }
          ]
        },
        { owner: 'Gemini', task: 'Dependent step', accept: 'Done', after: [1] }
      ]
    })
    await finishAgendaTurn(groups, room, source, source.turns[0], '', bots, gateOpts)
    const { posted } = await approveAgenda(groups, room, bots, undefined, source.id, {
      ...source,
      id: 'confirm-exhaust',
      turns: []
    })

    // Attempt 1 fails -> retry 1 dispatched
    const retry1 = await finishAgendaTurn(
      groups,
      room,
      posted[0],
      posted[0].turns[0],
      'First try',
      bots,
      gateOpts
    )
    expect(retry1).toHaveLength(1)

    // Attempt 2 fails -> retry cap (1) exhausted -> decision with gate-failed
    const finalRes = await finishAgendaTurn(
      groups,
      room,
      retry1![0],
      retry1![0].turns[0],
      'Second try',
      bots,
      gateOpts
    )
    expect(finalRes).toEqual([])
    const finalPlan = roomAgendas(groups, 'room')[0].agenda
    expect(finalPlan.phase).toBe('decision')
    expect(finalPlan.decisionReason).toBe('gate-failed')
    expect(finalPlan.items[0].failed).toBe(true)
    expect(finalPlan.items[1].dispatch).toBeUndefined()
  } finally {
    rmSync(workspace, { recursive: true, force: true })
    rmSync(artifacts, { recursive: true, force: true })
    fixture.dispose()
  }
})

it('enforces maxTotalTurns and maxDurationMs budget circuit breakers', async () => {
  const fixture = agendaFixture()
  const { bots, room, source, groups } = fixture
  try {
    submitStructuredAgendaProposal(groups, room, bots, source, source.turns[0], {
      title: 'Tight turn budget',
      budget: { maxTotalTurns: 1, maxDurationMs: 60_000 },
      items: [
        { owner: 'DeepSeek', task: 'Step 1', accept: 'Done 1' },
        { owner: 'Gemini', task: 'Step 2', accept: 'Done 2', after: [1] }
      ]
    })
    await finishAgendaTurn(groups, room, source, source.turns[0], '', bots)
    const { posted } = await approveAgenda(
      groups,
      room,
      bots,
      undefined,
      source.id,
      { ...source, id: 'confirm-budget', turns: [] },
      { now: 1_000 }
    )
    const afterOne = await finishAgendaTurn(
      groups,
      room,
      posted[0],
      posted[0].turns[0],
      'Step 1 done',
      bots,
      { now: 2_000 }
    )
    expect(afterOne).toEqual([])
    const plan = roomAgendas(groups, 'room')[0].agenda
    expect(plan.phase).toBe('decision')
    expect(plan.decisionReason).toBe('budget-exceeded')
    expect(plan.turnsUsed).toBe(1)
    expect(plan.items[0].reported).toBe(true)
    expect(plan.items[1].dispatch).toBeUndefined()
  } finally {
    fixture.dispose()
  }
})

it('supports controlled mid-flight DAG mutation with approval, rejection, and crash recovery of running gates', async () => {
  const fixture = agendaFixture()
  const { bots, room, source } = fixture
  let groups = fixture.groups
  const workspace = mkdtempSync(join(tmpdir(), 'orca-agenda-amend-'))
  const artifacts = mkdtempSync(join(tmpdir(), 'orca-agenda-art-'))
  try {
    submitStructuredAgendaProposal(groups, room, bots, source, source.turns[0], {
      title: 'Amendable DAG',
      items: [
        { owner: 'DeepSeek', task: 'Foundation', accept: 'Done' },
        { owner: 'Gemini', task: 'Integrate', accept: 'Integrated', after: [1] }
      ]
    })
    await finishAgendaTurn(groups, room, source, source.turns[0], '', bots)
    const { posted } = await approveAgenda(groups, room, bots, undefined, source.id, {
      ...source,
      id: 'confirm-amend',
      turns: []
    })

    // Propose writable split task #3 and rewire unexecuted #2 -> requires owner approval
    const proposed = await proposeAgendaAmendment(
      groups,
      room,
      bots,
      undefined,
      source.id,
      { botId: 'DeepSeek', memberSessionId: 'DeepSeek' },
      {
        planId: source.id,
        reason: 'Split schema migration out before integration',
        addItems: [
          {
            owner: 'DeepSeek',
            task: 'Run schema migration',
            accept: 'Schema updated',
            after: [1],
            gates: [
              {
                id: 'mig-file',
                kind: 'file-exists',
                label: 'Migration artifact',
                targetPath: 'migrated.flag',
                timeoutMs: 5_000,
                required: true
              }
            ]
          }
        ],
        updateItems: [{ itemNumber: 2, after: [1, 3] }]
      }
    )
    expect(proposed.applied).toBe(false)
    expect(proposed.amendment.requiresApproval).toBe(true)

    // Complete item #1 while amendment is pending -> item #2 is held until owner decides on the amendment
    const after1 = await finishAgendaTurn(
      groups,
      room,
      posted[0],
      posted[0].turns[0],
      'Foundation complete',
      bots
    )
    expect(after1).toEqual([])
    expect(roomAgendas(groups, 'room')[0].agenda.phase).toBe('decision')
    expect(roomAgendas(groups, 'room')[0].agenda.decisionReason).toBe('amendment')

    // Rejecting first amendment clears pendingAmendment and immediately dispatches item #2
    const rejected = await rejectAgendaAmendment(
      groups,
      room,
      bots,
      undefined,
      source.id,
      proposed.amendment.id
    )
    expect(rejected.agenda.pendingAmendment).toBeUndefined()
    expect(rejected.posted).toHaveLength(1)
    expect(rejected.posted[0].agendaStep).toEqual({ plan: source.id, item: 1 })

    // Propose a second writable task #3 (no mutation to completed #1 or in-flight #2)
    const proposed2 = await proposeAgendaAmendment(
      groups,
      room,
      bots,
      undefined,
      source.id,
      { botId: 'Gemini', memberSessionId: 'Gemini' },
      {
        planId: source.id,
        reason: 'Add final verification check',
        addItems: [
          {
            owner: 'DeepSeek',
            task: 'Write migrated.flag',
            accept: 'migrated.flag exists',
            after: [1],
            gates: [
              {
                id: 'flag-check',
                kind: 'file-exists',
                label: 'Flag file',
                targetPath: 'migrated.flag',
                timeoutMs: 5_000,
                required: true
              }
            ]
          }
        ]
      }
    )
    const approved = await approveAgendaAmendment(
      groups,
      room,
      bots,
      undefined,
      source.id,
      proposed2.amendment.id
    )
    expect(approved.agenda.items).toHaveLength(3)
    expect(approved.agenda.items[0].reported).toBe(true)
    expect(approved.posted).toHaveLength(1)
    expect(approved.posted[0].agendaStep).toEqual({ plan: source.id, item: 2 })

    // Simulate crash while item #3's gate was running, then recover across restart
    const beforeCrash = groups.store.message(source.id)!
    beforeCrash.agenda!.items[2].gateState = 'running'
    groups.store.update(beforeCrash)
    writeFileSync(join(workspace, 'migrated.flag'), '1', 'utf8')

    groups = fixture.restart()
    const recovered = await reconcileInterruptedAgendaGates(groups, room, bots, {
      workspacePath: workspace,
      artifactBaseDir: artifacts
    })
    expect(recovered).toEqual([])
    const afterRecovery = roomAgendas(groups, 'room')[0].agenda
    expect(afterRecovery.items[2].gateState).toBe('passed')
    expect(afterRecovery.items[2].reported).toBe(true)
  } finally {
    rmSync(workspace, { recursive: true, force: true })
    rmSync(artifacts, { recursive: true, force: true })
    fixture.dispose()
  }
})
