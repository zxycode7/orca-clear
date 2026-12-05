import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import { setAgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { claimProjectTaskRun } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { BotGroup } from '../../shared/bots/bot-group'
import { BotGroupRuntime } from './bot-group-runtime'

it('replays exactly one persisted send across restart and rejects replaced attachments with the same count', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'orca-task-replay-'))
  const path = join(dir, 'groups.db')
  const first = join(dir, 'one.png')
  const second = join(dir, 'two.png')
  writeFileSync(first, 'first')
  writeFileSync(second, 'second')
  const bot = makeTestBot()
  const member = {
    botId: bot.id,
    sessionId: 'bot-group-member-template',
    profile: { agent: bot.agent, soul: 'Design', version: 1 }
  }
  const room: BotGroup = {
    id: 'room',
    name: 'Design',
    projectId: 'project',
    folder: 'home',
    hostId: 'local',
    createdAt: 0,
    folderWorkspaceId: 'folder',
    revision: 1,
    members: [member],
    conversationKind: 'task',
    replyMode: { kind: 'bot', botId: bot.id },
    taskWorkspace: {
      kind: 'folder',
      workspaceId: 'copy',
      hostId: 'local',
      repoId: 'project',
      path: 'copy',
      sourcePath: dir
    }
  }
  let db = new OrchestrationDb(path)
  const open = () => {
    const runtime = {
      showRepo: async () => ({ id: 'project', executionHostId: 'local', path: dir }),
      getOrchestrationDb: () => db,
      bots: { list: () => [bot], assertEnabled: () => {} },
      notifyBotGroupsChanged: () => {},
      ensureStructuredAgentSessionHost: async () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the test holds the workspace writer so the real send persists without starting a provider.
    return new BotGroupRuntime(runtime as unknown as OrcaRuntimeService)
  }
  try {
    let groups = open()
    groups.store.put(room)
    groups.store.append({
      id: 'active',
      groupId: 'room',
      taskId: 'room',
      text: 'busy',
      createdAt: 1,
      author: { kind: 'owner' },
      turns: [
        {
          botId: bot.id,
          botName: bot.name,
          agent: bot.agent,
          avatar: null,
          operationId: 'held',
          sessionId: 'bot-group-member-run-held',
          memberSessionId: member.sessionId
        }
      ]
    })
    expect(claimProjectTaskRun(db, 'held')).toBe('claimed')
    setAgentSessionAttachmentStore(
      new AgentSessionAttachmentStore(join(dir, 'uploads'), { hasSession: () => true }),
      async () => {}
    )
    const input = {
      groupId: 'room',
      messageId: '85b018aa-d41c-42ab-b14e-b166ce9aa990',
      text: 'Review the design',
      images: [first],
      revision: 1
    }
    const posted = await groups.send(input, { local: true })
    expect(posted.images?.[0].path).not.toBe(first)
    db.close()
    db = new OrchestrationDb(path)
    groups = open()
    groups.store.put({ ...room, revision: 2, archived: true })
    expect(await groups.send(input, { local: true })).toEqual(posted)
    await expect(groups.send({ ...input, images: [second] }, { local: true })).rejects.toThrow()
    expect(groups.store.roomMessages('room', undefined, 10).map((m) => m.id)).toEqual([
      'active',
      input.messageId
    ])
    expect(groups.store.pending().map((p) => p.turn.operationId)).toEqual([
      posted.turns[0].operationId
    ])
  } finally {
    setAgentSessionAttachmentStore(null)
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
