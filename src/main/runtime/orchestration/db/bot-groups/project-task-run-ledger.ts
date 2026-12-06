import type { OrchestrationDbConnection } from '../orchestration-db'

import { READ_ONLY_RUN } from '../../../../../shared/bots/project-chat-session-id'

const reader = `GLOB '${READ_ONLY_RUN}*'`
const writerFree = `NOT EXISTS (
  SELECT 1 FROM project_task_runs AS active WHERE active.group_id=candidate.group_id
    AND active.session_id NOT ${reader} AND active.state IN ('running','unverified'))`
const available = `candidate.session_id ${reader} OR (${writerFree} AND NOT EXISTS (
  SELECT 1 FROM project_task_worker_stops hold WHERE hold.group_id=candidate.group_id))`

const releaseListeners = new Set<() => void>()
export function onProjectTaskRunReleased(listener: () => void): () => void {
  releaseListeners.add(listener)
  return () => releaseListeners.delete(listener)
}

function notifyRelease(): void {
  for (const listener of releaseListeners) {
    listener()
  }
}

/** Active operations only. Completed runs and their results remain in the group transcript. */
export function ensureProjectTaskRunLedger(conn: OrchestrationDbConnection): void {
  conn.db.exec(`CREATE TABLE IF NOT EXISTS project_task_runs (
    operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, session_id TEXT NOT NULL, message_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('pending','running','unverified')));
    CREATE TABLE IF NOT EXISTS project_task_worker_stops (
      dispatch_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, request_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS project_task_worker_stop_group ON project_task_worker_stops(group_id);
    CREATE INDEX IF NOT EXISTS project_task_run_queue ON project_task_runs(group_id,state);
    CREATE UNIQUE INDEX IF NOT EXISTS project_task_one_writer ON project_task_runs(group_id)
      WHERE session_id NOT ${reader} AND state IN ('running','unverified');`)
}

export function claimProjectTaskRun(
  conn: OrchestrationDbConnection,
  operationId: string
): 'claimed' | 'owned' | 'blocked' {
  const changed = conn.db
    .prepare(`UPDATE project_task_runs AS candidate SET state='running'
    WHERE operation_id=? AND state='pending' AND (${available})`)
    .run(operationId)
  if (changed.changes) {
    return 'claimed'
  }
  return conn.db
    .prepare('SELECT state FROM project_task_runs WHERE operation_id=?')
    .get(operationId)?.state === 'running'
    ? 'owned'
    : 'blocked'
}

export function settleProjectTaskRun(conn: OrchestrationDbConnection, operationId: string): void {
  if (
    conn.db.prepare('DELETE FROM project_task_runs WHERE operation_id=?').run(operationId).changes
  ) {
    notifyRelease()
  }
}

export function markProjectTaskRunUnverified(
  conn: OrchestrationDbConnection,
  operationId: string
): boolean {
  if (
    conn.db
      .prepare(
        "UPDATE project_task_runs SET state='unverified' WHERE operation_id=? AND state='running'"
      )
      .run(operationId).changes
  ) {
    notifyRelease()
    return true
  }
  return (
    conn.db
      .prepare("SELECT 1 FROM project_task_runs WHERE operation_id=? AND state='unverified'")
      .get(operationId) !== undefined
  )
}

export function nextPendingProjectTaskRun(
  conn: OrchestrationDbConnection,
  groupId: string
): string | null {
  const row = conn.db
    .prepare(
      `SELECT operation_id FROM project_task_runs AS candidate WHERE group_id=? AND state='pending' AND (${available}) ORDER BY rowid LIMIT 1`
    )
    .get(groupId)
  return row ? String(row.operation_id) : null
}

export function projectTaskHostHasWork(conn: OrchestrationDbConnection | null): boolean {
  if (
    !conn?.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_task_runs'")
      .get()
  ) {
    return false
  }
  const eligibility = hasWorkerStopTable(conn)
    ? available
    : `candidate.session_id ${reader} OR ${writerFree}`
  return !!conn.db
    .prepare(
      `SELECT 1 FROM project_task_runs AS candidate WHERE state='running' OR (state='pending' AND (${eligibility})) LIMIT 1`
    )
    .get()
}

export function projectTaskWorkspaceBusy(
  { db }: OrchestrationDbConnection,
  groupId: string
): boolean {
  return !!db
    .prepare(`SELECT 1 FROM project_task_runs WHERE group_id=? AND session_id NOT ${reader}
    UNION ALL SELECT 1 FROM project_task_worker_stops WHERE group_id=? LIMIT 1`)
    .get(groupId, groupId)
}

export function openProjectTaskRuns(
  conn: OrchestrationDbConnection,
  groupId: string
): { sessionId: string; operationId: string; state: 'pending' | 'running' | 'unverified' }[] {
  return conn.db
    .prepare(
      'SELECT session_id, operation_id, state FROM project_task_runs WHERE group_id=? ORDER BY rowid'
    )
    .all(groupId)
    .map((row) => {
      const { state } = row
      if (state !== 'pending' && state !== 'running' && state !== 'unverified') {
        throw new Error('Invalid project task run state.')
      }
      return { sessionId: String(row.session_id), operationId: String(row.operation_id), state }
    })
}

export function projectTaskWriters(conn: OrchestrationDbConnection) {
  return conn.db
    .prepare(`SELECT rowid, operation_id, group_id, session_id, state FROM project_task_runs
    WHERE state IN ('running','unverified') ORDER BY rowid`)
    .all()
    .map((row) => ({
      cursor: Number(row.rowid),
      operationId: String(row.operation_id),
      groupId: String(row.group_id),
      sessionId: String(row.session_id),
      state: String(row.state)
    }))
}

export function unsettledProjectTaskGroupIds(conn: OrchestrationDbConnection | null): string[] {
  if (
    !conn?.db
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_task_runs'")
      .get()
  ) {
    return []
  }
  const hasWorkerStops = hasWorkerStopTable(conn)
  return conn.db
    .prepare(
      `SELECT DISTINCT group_id FROM project_task_runs ${hasWorkerStops ? 'UNION SELECT group_id FROM project_task_worker_stops' : ''}`
    )
    .all()
    .map((row) => String(row.group_id))
}

/** Joins the caller's dispatch transaction, so an owned terminal is discoverable before it is ready. */
export function bindProjectTaskWorker(
  conn: OrchestrationDbConnection,
  dispatchId: string,
  operationId: string,
  sessionId: string
): void {
  const bound = conn.db
    .prepare(`INSERT INTO bot_group_worker_operations(dispatch_id,operation_id)
    SELECT ?,operation_id FROM project_task_runs WHERE operation_id=? AND session_id=? AND state='running'`)
    .run(dispatchId, operationId, sessionId)
  if (!bound.changes) {
    throw new Error('This project assignment can no longer start a worker.')
  }
}

function hasWorkerStopTable(conn: OrchestrationDbConnection): boolean {
  return !!conn.db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_task_worker_stops'")
    .get()
}
