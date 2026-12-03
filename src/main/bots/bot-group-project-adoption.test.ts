import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './bot-group-runtime'
import { adoptGroupProject } from './bot-group-project-adoption'
import { botHomeFolder } from './bot-home'
import { ensureTaskRunWorkspace, taskFolderChanges } from './bot-task-workspace'

it('adopts legacy history once and rejects downgraded writers without losing new work', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-adopt-'))
  try {
    testState.dir = join(root, 'profile')
    await mkdir(testState.dir)
    const store = createStore()
    const repo = makeRepo({ kind: 'folder', path: join(root, 'project') })
    await mkdir(repo.path)
    await writeFile(join(repo.path, 'source'), 'base')
    store.addRepo(repo)
    const bot = makeTestBot()
    store.saveBot(bot)
    const home = botHomeFolder(bot)
    await mkdir(home, { recursive: true })
    await writeFile(join(home, 'SOUL.md'), 'Review architecture')
    await writeFile(join(home, 'MEMORY.md'), 'Old private notes')
    const runtime = new OrcaRuntimeService(store)
    const groups = runtimeBotGroups(runtime)
    const group = {
      id: 'previous-room',
      name: 'Import this group',
      revision: 2,
      hostId: 'local' as const,
      folder: 'room',
      folderWorkspaceId: 'room-folder',
      createdAt: 1,
      replyMode: { kind: 'bot' as const, botId: bot.id },
      members: [{ botId: bot.id, sessionId: 'bot-group-member-old' }]
    }
    groups.store.put(group)
    const original = groups.store.append({
      id: 'old-post',
      groupId: group.id,
      author: { kind: 'owner' },
      text: 'Original words',
      createdAt: 123,
      turns: []
    })
    const params = { groupId: group.id, revision: 2, projectId: repo.id, projectHostId: 'local' }
    const initial = await adoptGroupProject(groups, params)
    expect(initial.taskWorkspace).toBeUndefined()
    await ensureTaskRunWorkspace(groups, group.id, true)
    expect(groups.store.get(group.id).taskWorkspace).toBeUndefined()
    await ensureTaskRunWorkspace(groups, group.id, false)
    const adopted = await adoptGroupProject(groups, params)
    expect((await adoptGroupProject(groups, params)).taskWorkspace).toEqual(adopted.taskWorkspace)
    expect(adopted.members[0].profile?.soul).toBe('Review architecture')
    expect(await readFile(join(home, 'MEMORY.md'), 'utf8')).toBe('Old private notes')
    expect(groups.store.message(original.id)).toEqual(original)
    expect(adopted.taskWorkspace?.kind).toBe('folder')
    if (!adopted.taskWorkspace) {
      throw new Error('Missing task workspace')
    }
    await writeFile(join(adopted.taskWorkspace.path, 'source'), 'unsaved work')
    const queued = groups.store.append(
      {
        id: 'new-post',
        groupId: group.id,
        taskId: group.id,
        createdAt: 456,
        text: 'New work',
        author: { kind: 'owner' },
        turns: [
          {
            operationId: 'in-flight',
            agent: 'codex',
            botId: bot.id,
            botName: bot.name,
            avatar: null,
            sessionId: 'new-run',
            memberSessionId: group.members[0].sessionId
          }
        ]
      },
      new Map([['in-flight', 'only this assignment']])
    )

    const db = runtime.getOrchestrationDb().db
    expect(() =>
      db
        .prepare(
          'INSERT INTO bot_groups(id,record) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record'
        )
        .run(group.id, JSON.stringify(group))
    ).toThrow('project-aware')
    expect(() =>
      db
        .prepare('INSERT INTO bot_group_messages(id,group_id,record) VALUES(?,?,?)')
        .run('legacy-write', group.id, JSON.stringify({ ...original, id: 'legacy-write' }))
    ).toThrow('project task chat')
    expect(() => groups.store.deleteGroup(group.id)).toThrow('Archive')
    expect(groups.store.message(original.id)).toEqual(original)
    expect(groups.store.operationMessage('in-flight')).toEqual(queued)
    expect(groups.store.pendingContext('in-flight')).toBe('only this assignment')
    expect(
      (await taskFolderChanges(runtime, group.id, adopted.taskWorkspace)).changes
    ).toMatchObject([{ path: 'source', kind: 'modified', conflict: false }])
  } finally {
    await closeTestStores()
    await rm(root, { recursive: true, force: true })
  }
})
