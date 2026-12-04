import { WORKER_SETTLED_STATES } from '../../terminal-authority/release/worker-terminal-ownership'
import { randomUUID } from 'node:crypto'
import type { OrchestrationDbConnection } from '../orchestration-db'

export type WorkerStopRequest = { dispatchId: string; groupId: string; requestId: string }

export function activeProjectWorkerIds(
  conn: OrchestrationDbConnection,
  groupId: string,
  threadId?: string,
  botId?: string,
  through = Number.MAX_SAFE_INTEGER
): string[] {
  const { db } = conn
  return db
    .prepare(`SELECT binding.dispatch_id FROM worker_dispatches worker
    JOIN bot_group_worker_operations binding ON binding.dispatch_id=worker.dispatch_id
    JOIN bot_group_operations op ON op.operation_id=binding.operation_id
    JOIN bot_group_messages post ON post.id=op.message_id
    LEFT JOIN project_task_worker_stops pending ON pending.dispatch_id=worker.dispatch_id
    WHERE post.group_id=? AND json_extract(post.record,'$.threadId') IS ?
    AND coalesce(json_extract(post.record,'$.rootSequence'),post.sequence)<=?
    AND (worker.state NOT IN (${WORKER_SETTLED_STATES.map(() => '?').join(',')}) OR pending.dispatch_id IS NOT NULL)
    AND (? IS NULL OR EXISTS (SELECT 1 FROM json_each(post.record,'$.turns') t
      WHERE json_extract(t.value,'$.operationId')=op.operation_id AND json_extract(t.value,'$.botId')=?))`)
    .all(groupId, threadId ?? null, through, ...WORKER_SETTLED_STATES, botId ?? null, botId ?? null)
    .map((row) => String(row.dispatch_id))
}

/** Called inside the transaction that fences the room. A worker can outlive its originating provider turn. */
export function reserveTaskWorkerStops(
  conn: OrchestrationDbConnection,
  groupId: string,
  threadId: string | undefined,
  botId: string | undefined,
  through: number
): WorkerStopRequest[] {
  const { db } = conn
  const ids = activeProjectWorkerIds(conn, groupId, threadId, botId, through)
  const insert = db.prepare(
    'INSERT OR IGNORE INTO project_task_worker_stops(dispatch_id,group_id,request_id) VALUES(?,?,?)'
  )
  const read = db.prepare('SELECT request_id FROM project_task_worker_stops WHERE dispatch_id=?')
  return ids.map((dispatchId) => {
    insert.run(dispatchId, groupId, randomUUID())
    return { dispatchId, groupId, requestId: String(read.get(dispatchId)!.request_id) }
  })
}

export function pendingTaskWorkerStops(conn: OrchestrationDbConnection): WorkerStopRequest[] {
  const { db } = conn
  return db
    .prepare('SELECT dispatch_id,group_id,request_id FROM project_task_worker_stops')
    .all()
    .map((row) => ({
      dispatchId: String(row.dispatch_id),
      groupId: String(row.group_id),
      requestId: String(row.request_id)
    }))
}

export function settleTaskWorkerStop(
  conn: OrchestrationDbConnection,
  request: WorkerStopRequest
): void {
  conn.db
    .prepare('DELETE FROM project_task_worker_stops WHERE dispatch_id=? AND request_id=?')
    .run(request.dispatchId, request.requestId)
}
