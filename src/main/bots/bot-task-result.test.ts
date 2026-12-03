import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotGroupRuntime } from './bot-group-runtime'
import { reportTaskResult } from './bot-task-result'

it('queues one continuation of a persisted assignment once all children have reported, including a failed child', async () => {
  const root = mkdtempSync(join(tmpdir(), 'orca-task-results-'))
  const file = join(root, 'orchestration.db')
  let db = new OrchestrationDb(file)
  const open = () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: task result persistence only requires the actual host orchestration database.
    return new BotGroupRuntime({ getOrchestrationDb: () => db } as OrcaRuntimeService)
  }
  const bots = ['pm', 'design', 'dev'].map((id) => makeTestBot({ id, name: id }))
  const room: BotGroup = {
    id: 'room',
    projectId: 'project',
    conversationKind: 'task',
    name: 'Ship CSV',
    hostId: 'local',
    revision: 1,
    folder: 'room',
    folderWorkspaceId: 'room-home',
    createdAt: 0,
    replyMode: { kind: 'bot', botId: 'pm' },
    members: bots.map((bot) => ({
      botId: bot.id,
      sessionId: `bot-group-member-${bot.id}`,
      profile: { soul: bot.id, agent: 'codex', version: 1 }
    })),
    taskWorkspace: {
      kind: 'git',
      workspaceId: 'worktree',
      path: '/worktree',
      repoId: 'project',
      hostId: 'local',
      branch: 'csv',
      baseCommit: 'abc'
    }
  }
  const turn = (botId: string): BotGroupTurn => ({
    botId,
    botName: botId,
    agent: 'codex',
    avatar: null,
    operationId: `op-${botId}`,
    sessionId: `bot-group-member-run-op-${botId}`,
    memberSessionId: `bot-group-member-${botId}`
  })
  const message = (id: string, botTurn: BotGroupTurn): Omit<BotGroupMessage, 'sequence'> => ({
    id,
    author: { kind: 'owner' },
    text: id,
    groupId: 'room',
    taskId: 'room',
    createdAt: 0,
    turns: [botTurn]
  })
  try {
    let groups = open()
    groups.store.put(room)
    const parent = groups.store.append(
      message('parent', { ...turn('pm'), handedOff: ['design', 'dev'] })
    )
    const child = (id: string, botTurn: BotGroupTurn) =>
      groups.store.append({
        ...message(id, botTurn),
        parentOperationId: 'op-pm',
        rootRequestId: parent.id,
        rootSequence: parent.sequence,
        author: { kind: 'bot', id: 'pm', name: 'pm' }
      })
    const design = child('design-msg', { ...turn('design'), reply: 'approved' })
    const dev = child('dev-msg', { ...turn('dev'), error: 'provider refused the operation' })
    expect(await reportTaskResult(groups, room, design, design.turns[0], bots)).toEqual([])
    db.close()
    db = new OrchestrationDb(file)
    groups = open()
    const [continuation] = await reportTaskResult(groups, room, dev, dev.turns[0], bots)
    expect(continuation).toMatchObject({
      id: 'task-result:op-pm',
      rootRequestId: 'parent',
      taskId: 'room',
      turns: [{ botId: 'pm', memberSessionId: 'bot-group-member-pm' }]
    })
    expect(continuation.text).toContain('dev-msg (failed)')
    expect(await reportTaskResult(groups, room, dev, dev.turns[0], bots)).toEqual([])
    expect(groups.store.pending().map((p) => p.turn.operationId)).toEqual([
      continuation.turns[0].operationId
    ])
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
