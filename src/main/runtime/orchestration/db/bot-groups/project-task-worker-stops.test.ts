import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { claimProjectTaskRun } from './project-task-run-ledger'
import { BotGroupStore } from '../../../../bots/bot-group-store'
import { OrchestrationDb } from '../orchestration-db'
import {
  pendingTaskWorkerStops,
  reserveTaskWorkerStops,
  settleTaskWorkerStop
} from './project-task-worker-stops'

it('reopens the same stop request without reserving another member, thread, group or later root', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'orca-group-stop-'))
  const file = join(dir, 'runs.db')
  let db = new OrchestrationDb(file)
  try {
    const store = new BotGroupStore(db)
    const work = (
      operationId: string,
      groupId: string,
      botId: string,
      threadId?: string,
      rootSequence?: number
    ) => {
      const post = store.append({
        id: operationId,
        groupId,
        threadId,
        taskId: groupId,
        rootSequence,
        createdAt: 1,
        author: { kind: 'owner' },
        text: 'Work',
        turns: [
          {
            operationId,
            botId,
            botName: botId,
            agent: 'codex',
            avatar: null,
            sessionId: `bot-group-member-run-${operationId}`,
            memberSessionId: `member-${botId}`
          }
        ]
      })
      const task = db.createTask({ runId: 'run_legacy_local', spec: operationId })
      const { dispatch } = db.createStartingWorkerDispatch({
        creator: { kind: 'system' },
        maxDepth: 4,
        taskId: task.id,
        startOptions: {},
        bindOwner: (id) => store.bindWorker(id, operationId)
      })
      return { id: dispatch.id, sequence: post.sequence }
    }
    const root = work('root', 'a', 'planner')
    const assigned = work('handoff', 'a', 'builder', undefined, root.sequence)
    work('later', 'a', 'builder')
    work('thread', 'a', 'builder', 'thread', root.sequence)
    work('other', 'b', 'builder', undefined, root.sequence)
    const requests = reserveTaskWorkerStops(db, 'a', undefined, 'builder', root.sequence)
    expect(requests.map((row) => row.dispatchId)).toEqual([assigned.id])
    db.close()
    db = new OrchestrationDb(file)
    expect(pendingTaskWorkerStops(db)).toEqual(requests)
    expect(claimProjectTaskRun(db, 'later')).toBe('blocked')
    expect(claimProjectTaskRun(db, 'other')).toBe('claimed')
    expect(reserveTaskWorkerStops(db, 'a', undefined, 'builder', root.sequence)).toEqual(requests)
    expect(
      reserveTaskWorkerStops(db, 'a', undefined, undefined, root.sequence)
        .map((row) => row.dispatchId)
        .sort()
    ).toEqual([root.id, assigned.id].sort())
    for (const request of pendingTaskWorkerStops(db)) {
      settleTaskWorkerStop(db, request)
    }
    expect(claimProjectTaskRun(db, 'later')).toBe('claimed')
  } finally {
    db.close()
    await rm(dir, { recursive: true, force: true })
  }
})
