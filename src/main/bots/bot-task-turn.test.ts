import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { BotGroup, BotGroupMember } from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { BotGroupStore } from './bot-group-store'
import { taskRunReservation, TaskRunContext, taskTurnBody } from './bot-task-turn'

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
