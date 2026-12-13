import Database from '../sqlite/sync-database'
import type { BotGroup } from '../../shared/bots/bot-group'
import {
  SubWorktreeMergeEntrySchema,
  type SubWorktreeMergeEntry,
  type SubWorktreeMergeStatus
} from '../../shared/bots/bot-task-workspace'

// The group store's tables, and what keeps their records whole across builds.

/**
 * Fields an older build drops when it writes a record back, since its schema strips keys it
 * doesn't know: a rollback, then an edit, a new thread or a turn update, would lose the paired
 * roster, the remote answers and the image refs. The database keeps them, so the trigger runs in
 * whichever build writes. A build that knows a field clears it by writing an empty list.
 */
const KEPT_FIELDS = [
  ['bot_groups', 'remoteMembers'],
  ['bot_group_messages', 'agenda'],
  ['bot_group_messages', 'agendaDraft'],
  ['bot_group_messages', 'agendaStep'],
  ['bot_group_messages', 'images'],
  ['bot_group_messages', 'remoteAsks']
] as const

function keepFieldTrigger(table: string, field: string): string {
  const path = `'$.${field}'`
  return `CREATE TRIGGER IF NOT EXISTS ${table}_keep_${field} AFTER UPDATE OF record ON ${table}
    WHEN json_type(NEW.record, ${path}) IS NULL AND json_type(OLD.record, ${path}) IS NOT NULL
    BEGIN
      UPDATE ${table} SET record = json_set(record, ${path}, OLD.record -> ${path}) WHERE rowid = NEW.rowid;
    END;`
}

/** `put` stores no remote members as an empty list; it reads as none. */
export function withoutClearedRoster(group: BotGroup): BotGroup {
  if (group.remoteMembers?.length !== 0) {
    return group
  }
  const { remoteMembers: _cleared, ...rest } = group
  return rest
}

/**
 * Indexes the questions of posts added since the last pass: those from before this table existed,
 * and those a build that asks without indexing added since. The scan goes by sequence, which only
 * grows, so each startup reads only new posts. A damaged record is skipped, and the pass never
 * stops the store from opening. A trigger drops a post's rows when any build deletes the post;
 * rows left from before the trigger existed are dropped once, when it is created.
 */
function indexRemoteAsks(db: Database): boolean {
  db.exec('SAVEPOINT bot_group_remote_asks')
  try {
    const dropsRows = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'bot_group_messages_drop_remote_asks'"
      )
      .get()
    if (!dropsRows) {
      db.exec(`CREATE TRIGGER bot_group_messages_drop_remote_asks AFTER DELETE ON bot_group_messages
          BEGIN DELETE FROM bot_group_remote_asks WHERE message_id = OLD.id; END;
        DELETE FROM bot_group_remote_asks WHERE message_id NOT IN (SELECT id FROM bot_group_messages);`)
    }
    const scanned = db
      .prepare('SELECT sequence FROM bot_group_remote_asks_scanned WHERE id = 1')
      .get()
    db.prepare(
      `WITH m AS (
        SELECT id, CASE WHEN json_valid(record) THEN record ELSE '{}' END AS record
        FROM bot_group_messages WHERE sequence > ?)
      INSERT OR IGNORE INTO bot_group_remote_asks(request_id, message_id)
      SELECT json_extract(m.record, ask.fullkey || '.requestId'), m.id
      FROM m, json_each(m.record, '$.remoteAsks') ask
      WHERE json_type(m.record, ask.fullkey || '.requestId') = 'text'`
    ).run(Number(scanned?.sequence ?? 0))
    db.exec(`INSERT OR REPLACE INTO bot_group_remote_asks_scanned(id, sequence)
        SELECT 1, coalesce(max(sequence), 0) FROM bot_group_messages;
      RELEASE bot_group_remote_asks;`)
    return true
  } catch (error) {
    db.exec('ROLLBACK TO bot_group_remote_asks')
    db.exec('RELEASE bot_group_remote_asks')
    console.warn('[bot-groups] could not index remote questions', error)
    return false
  }
}

/** Whether older posts' questions are all indexed. */
export function createBotGroupTables(db: Database): boolean {
  db.exec(`CREATE TABLE IF NOT EXISTS bot_groups (id TEXT PRIMARY KEY, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_messages (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      group_id TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_operations (operation_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_pending (operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, context TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_worker_operations (dispatch_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_worker_operation ON bot_group_worker_operations(operation_id);
    CREATE INDEX IF NOT EXISTS bot_group_messages_room ON bot_group_messages(group_id, sequence);
    -- Same expression as roomMessages, so a room page reads only its own thread's rows; any build's writes keep it current.
    CREATE INDEX IF NOT EXISTS bot_group_messages_thread
      ON bot_group_messages(group_id, coalesce(json_extract(record, '$.threadId'), ''), sequence);
    CREATE INDEX IF NOT EXISTS bot_group_agendas ON bot_group_messages(
      group_id, coalesce(json_extract(record, '$.threadId'), ''), sequence)
      WHERE json_type(record, '$.agenda') = 'object';
    CREATE TABLE IF NOT EXISTS bot_group_sidebar (group_id TEXT PRIMARY KEY, sidebar_order INTEGER, latest TEXT);
    -- The post each remote question went with, so its answer's mail finds it without reading rooms.
    CREATE TABLE IF NOT EXISTS bot_group_remote_asks (request_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_remote_asks_message ON bot_group_remote_asks(message_id);
    CREATE TABLE IF NOT EXISTS bot_group_remote_asks_scanned (id INTEGER PRIMARY KEY CHECK (id = 1), sequence INTEGER NOT NULL);`)
  for (const [table, field] of KEPT_FIELDS) {
    db.exec(keepFieldTrigger(table, field))
  }
  ensureSubWorktreeMergeTable(db)
  return indexRemoteAsks(db)
}

export function ensureSubWorktreeMergeTable(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS bot_group_subworktree_merges (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      record TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_subworktree_merges_group_status
      ON bot_group_subworktree_merges(group_id, status, created_at);`)
  const hasBotGroups = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bot_groups'")
    .get()
  if (hasBotGroups) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS bot_groups_drop_subworktree_merges AFTER DELETE ON bot_groups
      BEGIN DELETE FROM bot_group_subworktree_merges WHERE group_id = OLD.id; END;`)
  }
}

export type SubWorktreeMergeAccess = {
  put: (entry: SubWorktreeMergeEntry) => void
  get: (id: string) => SubWorktreeMergeEntry | null
  list: (groupId: string, status?: SubWorktreeMergeStatus) => SubWorktreeMergeEntry[]
  listPending: (groupId?: string) => SubWorktreeMergeEntry[]
}

function parseSubWorktreeMergeRow(row: Record<string, unknown>): SubWorktreeMergeEntry {
  return SubWorktreeMergeEntrySchema.parse(JSON.parse(String(row.record)))
}

export type SubWorktreeMergeDatabaseSource = Database | { readonly db?: Database | null } | null

function extractSubWorktreeDatabase(source: SubWorktreeMergeDatabaseSource): Database | null {
  if (!source) {
    return null
  }
  if (source instanceof Database) {
    return source
  }
  if ('db' in source && source.db instanceof Database) {
    return source.db
  }
  return null
}

function compareByCreatedAtThenId(a: SubWorktreeMergeEntry, b: SubWorktreeMergeEntry): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id)
}

export function createSubWorktreeMergeAccess(
  source: SubWorktreeMergeDatabaseSource
): SubWorktreeMergeAccess {
  const db = extractSubWorktreeDatabase(source)
  if (!db) {
    const entries = new Map<string, SubWorktreeMergeEntry>()
    return {
      put(entry) {
        const valid = SubWorktreeMergeEntrySchema.parse(entry)
        entries.set(valid.id, valid)
      },
      get(id) {
        return entries.get(id) ?? null
      },
      list(groupId, status) {
        return [...entries.values()]
          .filter(
            (entry) =>
              entry.groupId === groupId && (status === undefined || entry.status === status)
          )
          .sort(compareByCreatedAtThenId)
      },
      listPending(groupId) {
        return [...entries.values()]
          .filter(
            (entry) =>
              (groupId === undefined || entry.groupId === groupId) &&
              (entry.status === 'queued-merge' || entry.status === 'merging')
          )
          .sort(compareByCreatedAtThenId)
      }
    }
  }
  ensureSubWorktreeMergeTable(db)
  return {
    put(entry) {
      const valid = SubWorktreeMergeEntrySchema.parse(entry)
      db.prepare(
        `INSERT INTO bot_group_subworktree_merges(id, group_id, status, created_at, record)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           group_id = excluded.group_id,
           status = excluded.status,
           created_at = excluded.created_at,
           record = excluded.record`
      ).run(valid.id, valid.groupId, valid.status, valid.createdAt, JSON.stringify(valid))
    },
    get(id) {
      const row = db.prepare('SELECT record FROM bot_group_subworktree_merges WHERE id = ?').get(id)
      return row ? parseSubWorktreeMergeRow(row) : null
    },
    list(groupId, status) {
      const rows =
        status === undefined
          ? db
              .prepare(
                `SELECT record FROM bot_group_subworktree_merges
                 WHERE group_id = ?
                 ORDER BY created_at ASC, id ASC`
              )
              .all(groupId)
          : db
              .prepare(
                `SELECT record FROM bot_group_subworktree_merges
                 WHERE group_id = ? AND status = ?
                 ORDER BY created_at ASC, id ASC`
              )
              .all(groupId, status)
      return rows.map(parseSubWorktreeMergeRow)
    },
    listPending(groupId) {
      const rows =
        groupId === undefined
          ? db
              .prepare(
                `SELECT record FROM bot_group_subworktree_merges
                 WHERE status IN ('queued-merge', 'merging')
                 ORDER BY created_at ASC, id ASC`
              )
              .all()
          : db
              .prepare(
                `SELECT record FROM bot_group_subworktree_merges
                 WHERE group_id = ? AND status IN ('queued-merge', 'merging')
                 ORDER BY created_at ASC, id ASC`
              )
              .all(groupId)
      return rows.map(parseSubWorktreeMergeRow)
    }
  }
}
