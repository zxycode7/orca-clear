import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotGroupRuntime } from './bot-group-runtime'
import { roomAgendas } from './room-agendas'
import { approveAgenda, finishAgendaTurn } from './project-agenda-runtime'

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
      (await finish(review, '- [!] #7 | requirement | Field 7 is lost on import')) ?? []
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
        '## Agenda · Export',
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
