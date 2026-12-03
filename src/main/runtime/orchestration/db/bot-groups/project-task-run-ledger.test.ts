import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'
import { BotGroupStore } from '../../../../bots/bot-group-store'
import {
  claimProjectTaskRun,
  markProjectTaskRunUnverified,
  nextPendingProjectTaskRun,
  settleProjectTaskRun
} from './project-task-run-ledger'

it('retains an unverified workspace writer across restart and only admits its successor after settlement', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-task-writers-'))
  const file = join(dir, 'run.db')
  let db = new OrchestrationDb(file)
  try {
    const store = new BotGroupStore(db)
    store.append(
      {
        id: 'post',
        groupId: 'room',
        taskId: 'room',
        author: { kind: 'owner' },
        text: 'Work',
        createdAt: 1,
        turns: ['a', 'b', 'review'].map((id) => ({
          operationId: id,
          botId: id,
          botName: id,
          avatar: null,
          agent: 'codex',
          sessionId: (id === 'review' ? 'bot-group-member-run-ro-' : 'bot-group-member-run-') + id,
          memberSessionId: `member-${id}`
        }))
      },
      new Map([
        ['a', 'a-context'],
        ['b', 'b-context']
      ])
    )
    expect(db.db.prepare('SELECT operation_id FROM bot_group_pending').all()).toEqual([])
    expect(claimProjectTaskRun(db, 'a')).toBe('claimed')
    expect(claimProjectTaskRun(db, 'b')).toBe('blocked')
    markProjectTaskRunUnverified(db, 'a')
    expect(claimProjectTaskRun(db, 'review')).toBe('claimed')
    db.close()
    db = new OrchestrationDb(file)
    const reopened = new BotGroupStore(db)
    expect(reopened.pendingContext('b')).toBe('b-context')
    expect(claimProjectTaskRun(db, 'b')).toBe('blocked')
    settleProjectTaskRun(db, 'a')
    expect(nextPendingProjectTaskRun(db, 'room')).toBe('b')
    expect(claimProjectTaskRun(db, 'b')).toBe('claimed')
    expect(claimProjectTaskRun(db, 'b')).toBe('owned')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
