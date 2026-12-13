import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type {
  BotGroup,
  BotGroupMember,
  BotGroupMessage,
  BotGroupTurn
} from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { BotGroupStore } from './bot-group-store'
import {
  TASK_TURN_OUTPUT_ETIQUETTE,
  taskRunReservation,
  TaskRunContext,
  taskTurnBody
} from './bot-task-turn'

it('restores the dispatch profile and authorizes the admitted membership lifetime, even when the same bot rejoins', () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-task-room-'))
  const path = join(directory, 'groups.db')
  let db = new OrchestrationDb(path)
  try {
    let store = new BotGroupStore(db)
    const member: BotGroupMember = {
      botId: 'review',
      sessionId: 'bot-group-member-lifetime1',
      profile: { agent: 'codex', soul: 'Review the patch.', version: 1, readOnly: true }
    }
    const group: BotGroup = {
      id: 'task-1',
      projectId: 'repo',
      conversationKind: 'task',
      name: 'Export CSV',
      hostId: 'local',
      revision: 1,
      folder: 'room-home',
      folderWorkspaceId: 'home',
      createdAt: 1,
      replyMode: { kind: 'mentions' },
      members: [member],
      taskWorkspace: {
        kind: 'folder',
        workspaceId: 'folder:copy',
        repoId: 'repo',
        hostId: 'local',
        path: 'copy',
        sourcePath: 'project'
      }
    }
    store.put(group)
    const bot = makeTestBot({ id: 'review' })
    const { context, ...run } = taskRunReservation(group, member, [bot], 'op-1')
    const turn = { ...run, operationId: 'op-1', botId: 'review', botName: 'Reviewer', avatar: null }
    store.append({
      id: 'earlier',
      groupId: 'task-1',
      taskId: 'task-1',
      author: { kind: 'owner' },
      text: 'previous private discussion',
      createdAt: 1,
      turns: []
    })
    store.append(
      {
        id: 'trigger',
        groupId: 'task-1',
        taskId: 'task-1',
        author: { kind: 'owner' },
        text: 'Inspect the latest diff.',
        createdAt: 2,
        turns: [turn]
      },
      new Map([['op-1', context]])
    )
    db.close()
    db = new OrchestrationDb(path)
    store = new BotGroupStore(db)
    const reserved = store.operationMessage('op-1')!
    const body = taskTurnBody(
      reserved,
      reserved.turns[0],
      TaskRunContext.parse(JSON.parse(store.pendingContext('op-1')!))
    )
    expect(JSON.stringify(body)).toContain('Review the patch.')
    expect(JSON.stringify(body)).toContain('Inspect the latest diff.')
    expect(JSON.stringify(body)).not.toContain('previous private discussion')
    expect(store.memberOf('bot-group-member-run-ro-op-1')?.member.sessionId).toBe(
      'bot-group-member-lifetime1'
    )
    expect(store.memberOf('bot-group-member-run-op-1')).toBeNull()
    expect(store.memberOf('bot-group-member-run-invented')).toBeNull()
    store.put({
      ...group,
      revision: 2,
      members: [{ ...member, sessionId: 'bot-group-member-lifetime2' }]
    })
    expect(store.memberOf('bot-group-member-run-ro-op-1')).toBeNull()
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})

it('injects zero-slop output etiquette across task modes while preserving stateless zero-memory execution', () => {
  const basePending = TaskRunContext.parse({
    profile: {
      agent: 'claude',
      soul: 'Implement the assigned change.',
      version: 1,
      readOnly: false
    },
    roster: [
      { id: 'eng', name: 'Engineer', role: 'Implement changes.' },
      { id: 'rev', name: 'Reviewer', role: 'Review patches.' }
    ]
  })
  const turn: BotGroupTurn = {
    operationId: 'op-etiquette',
    sessionId: 'bot-group-member-run-op-etiquette',
    memberSessionId: 'bot-group-member-lifetime-eng',
    profileVersion: 1,
    agent: 'claude',
    botId: 'eng',
    botName: 'Engineer',
    avatar: null
  }
  const baseMessage: BotGroupMessage = {
    id: 'msg-1',
    groupId: 'task-42',
    taskId: 'task-42',
    sequence: 1,
    author: { kind: 'owner' },
    text: 'Fix the timeout handling.',
    createdAt: 100,
    turns: [turn]
  }

  const cases = [
    { label: 'direct-or-delegation', message: baseMessage, pending: basePending },
    {
      label: 'agenda-item',
      message: { ...baseMessage, agendaStep: { plan: 'plan-1', item: 0 } },
      pending: basePending
    },
    {
      label: 'lead-review',
      message: { ...baseMessage, agendaStep: { plan: 'plan-1' } },
      pending: basePending
    },
    {
      label: 'agenda-draft',
      message: { ...baseMessage, agendaDraft: true as const },
      pending: basePending
    },
    {
      label: 'discussion-snapshot',
      message: baseMessage,
      pending: {
        ...basePending,
        profile: { ...basePending.profile, readOnly: true },
        discussion: { runs: [], workers: 1, history: [] }
      }
    },
    {
      label: 'adversarial-review',
      message: { ...baseMessage, agendaStep: { plan: 'plan-1' } },
      pending: {
        ...basePending,
        profile: { ...basePending.profile, readOnly: true },
        adversarialStep: {
          planId: 'plan-1',
          reviewerId: 'rev-1',
          lens: 'security-reliability' as const,
          passIndex: 1,
          heterogeneous: true,
          agent: 'claude'
        }
      }
    }
  ]

  for (const scenario of cases) {
    const body = taskTurnBody(scenario.message, turn, scenario.pending)
    const firstBlock = body.blocks[0]
    expect(firstBlock?.type).toBe('text')
    const prompt = firstBlock?.type === 'text' ? firstBlock.text : ''

    expect(prompt, scenario.label).toContain(TASK_TURN_OUTPUT_ETIQUETTE)
    expect(prompt, scenario.label).toContain('Lead with the conclusion')
    expect(prompt, scenario.label).toContain('objective evidence anchors')
    expect(prompt, scenario.label).toContain('decorative emoji spam')
    expect(prompt, scenario.label).toContain('No sycophantic openers')
    expect(prompt, scenario.label).toContain('never claim an unrun command or test passed')

    // Stateless Bot iron law: no long-term Bot memory or cross-room memory injection.
    expect(prompt, scenario.label).not.toContain('MEMORY.md')
    expect('memorySource' in body, scenario.label).toBe(false)
  }
})
