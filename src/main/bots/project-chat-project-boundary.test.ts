import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './bot-group-runtime'
import { ensureTaskRunWorkspace } from './bot-task-workspace'

it('requires a registered project and refuses to reuse a workspace belonging to a different one', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-chat-project-'))
  try {
    testState.dir = join(root, 'profile')
    await mkdir(testState.dir)
    const store = createStore()
    const a = makeRepo({
      id: 'project-a',
      kind: 'folder',
      displayName: 'Studio',
      path: join(root, 'first')
    })
    const b = makeRepo({
      id: 'project-b',
      kind: 'folder',
      displayName: 'Studio',
      path: join(root, 'second')
    })
    for (const repo of [a, b]) {
      await mkdir(repo.path)
      store.addRepo(repo)
    }
    const runtime = new OrcaRuntimeService(store)
    const groups = runtimeBotGroups(runtime)
    const members = { name: 'Review', botIds: ['member'] }
    await expect(groups.create(members)).rejects.toThrow('Select a project folder')
    await expect(
      groups.create({ ...members, projectId: 'missing', conversationKind: 'direct' })
    ).rejects.toThrow()
    expect(groups.store.listing()).toEqual([])
    const record = {
      id: 'review',
      hostId: 'local' as const,
      name: 'Review',
      folder: 'review',
      folderWorkspaceId: 'room',
      revision: 1,
      members: [],
      createdAt: 1,
      replyMode: { kind: 'mentions' as const }
    }
    groups.store.put(record)
    await expect(
      groups.send({ groupId: record.id, revision: 1, text: 'Start', messageId: 'unscoped' })
    ).rejects.toThrow('Choose a project')
    expect(groups.store.message('unscoped')).toBeNull()
    const group = {
      ...record,
      projectId: a.id,
      projectHostId: 'local' as const,
      conversationKind: 'task' as const
    }
    groups.store.put(group)
    expect((await ensureTaskRunWorkspace(groups, group.id, true)).path).toBe(a.path)
    groups.store.put({
      ...group,
      taskWorkspace: {
        kind: 'folder',
        repoId: b.id,
        hostId: 'local',
        sourcePath: b.path,
        path: b.path,
        workspaceId: 'second-room'
      }
    })
    await expect(ensureTaskRunWorkspace(groups, group.id, false)).rejects.toThrow(
      'no longer belongs'
    )
    groups.store.put(group)
    await rm(a.path, { recursive: true, force: true })
    await expect(ensureTaskRunWorkspace(groups, group.id, true)).rejects.toThrow(
      'unavailable on its host'
    )
  } finally {
    await closeTestStores()
    await rm(root, { recursive: true, force: true })
  }
})
