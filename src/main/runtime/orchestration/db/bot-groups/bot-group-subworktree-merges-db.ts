import {
  SubWorktreeMergeEntrySchema,
  type SubWorktreeMergeEntry,
  type SubWorktreeMergeStatus
} from '../../../../../shared/bots/bot-task-workspace'
import type { OrchestrationDbConnection } from '../orchestration-db'

function parseSubWorktreeMergeRow(row: Record<string, unknown>): SubWorktreeMergeEntry {
  return SubWorktreeMergeEntrySchema.parse(JSON.parse(String(row.record)))
}

export function ensureBotGroupSubWorktreeMergeTables(conn: OrchestrationDbConnection): void {
  conn.db.exec(`CREATE TABLE IF NOT EXISTS bot_group_subworktree_merges (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      record TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_subworktree_merges_group_status
      ON bot_group_subworktree_merges(group_id, status, created_at);
    CREATE TRIGGER IF NOT EXISTS bot_groups_drop_subworktree_merges AFTER DELETE ON bot_groups
      BEGIN DELETE FROM bot_group_subworktree_merges WHERE group_id = OLD.id; END;`)
}

export function putBotGroupSubWorktreeMerge(
  this: OrchestrationDbConnection,
  entry: SubWorktreeMergeEntry
): void {
  const valid = SubWorktreeMergeEntrySchema.parse(entry)
  this.db
    .prepare(
      `INSERT INTO bot_group_subworktree_merges(id, group_id, status, created_at, record)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         group_id = excluded.group_id,
         status = excluded.status,
         created_at = excluded.created_at,
         record = excluded.record`
    )
    .run(valid.id, valid.groupId, valid.status, valid.createdAt, JSON.stringify(valid))
}

export function getBotGroupSubWorktreeMerge(
  this: OrchestrationDbConnection,
  id: string
): SubWorktreeMergeEntry | null {
  const row = this.db
    .prepare('SELECT record FROM bot_group_subworktree_merges WHERE id = ?')
    .get(id)
  return row ? parseSubWorktreeMergeRow(row) : null
}

export function listBotGroupSubWorktreeMerges(
  this: OrchestrationDbConnection,
  groupId: string,
  status?: SubWorktreeMergeStatus
): SubWorktreeMergeEntry[] {
  const rows =
    status === undefined
      ? this.db
          .prepare(
            `SELECT record FROM bot_group_subworktree_merges
             WHERE group_id = ?
             ORDER BY created_at ASC, id ASC`
          )
          .all(groupId)
      : this.db
          .prepare(
            `SELECT record FROM bot_group_subworktree_merges
             WHERE group_id = ? AND status = ?
             ORDER BY created_at ASC, id ASC`
          )
          .all(groupId, status)
  return rows.map(parseSubWorktreeMergeRow)
}

export function listPendingBotGroupSubWorktreeMerges(
  this: OrchestrationDbConnection,
  groupId?: string
): SubWorktreeMergeEntry[] {
  const rows =
    groupId === undefined
      ? this.db
          .prepare(
            `SELECT record FROM bot_group_subworktree_merges
             WHERE status IN ('queued-merge', 'merging')
             ORDER BY created_at ASC, id ASC`
          )
          .all()
      : this.db
          .prepare(
            `SELECT record FROM bot_group_subworktree_merges
             WHERE group_id = ? AND status IN ('queued-merge', 'merging')
             ORDER BY created_at ASC, id ASC`
          )
          .all(groupId)
  return rows.map(parseSubWorktreeMergeRow)
}

export const botGroupSubWorktreeMergeDbMethods = {
  putBotGroupSubWorktreeMerge,
  getBotGroupSubWorktreeMerge,
  listBotGroupSubWorktreeMerges,
  listPendingBotGroupSubWorktreeMerges
}
