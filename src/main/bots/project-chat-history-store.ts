import { projectChatScanWindow, readProjectChatLibrary } from './project-chat-library'
import type Database from '../sqlite/sync-database'
import type {
  ProjectChatHistoryEntry,
  ProjectChatHistoryPage,
  ProjectChatHistoryQuery
} from '../../shared/bots/project-chat-history'

// Keep public posts and replies ordered separately from provider-private journals.
const projectPost = `EXISTS (SELECT 1 FROM bot_groups g WHERE g.id = NEW.group_id
  AND json_extract(g.record, '$.projectId') IS NOT NULL)`
const columns =
  'group_id, thread_id, entry_id, post_id, author_id, author_name, body, at, attachments'
const save = `ON CONFLICT(group_id,thread_id,entry_id) DO UPDATE SET
  author_id=excluded.author_id, author_name=excluded.author_name, body=excluded.body,
  at=excluded.at, attachments=excluded.attachments
  WHERE body <> excluded.body OR attachments <> excluded.attachments OR author_name <> excluded.author_name
    OR author_id <> excluded.author_id OR at <> excluded.at`
const thread = "coalesce(json_extract(NEW.record,'$.threadId'),'')"
const indexPost = `INSERT INTO project_chat_history (${columns})
  VALUES (NEW.group_id,${thread},NEW.id,NEW.id,
    coalesce(json_extract(NEW.record,'$.author.id'),'owner'),coalesce(json_extract(NEW.record,'$.author.name'),'owner'),
    json_extract(NEW.record,'$.text'),json_extract(NEW.record,'$.createdAt'),
    (SELECT json_group_array(json_extract(value,'$.name')) FROM json_each(NEW.record,'$.images')))
  ${save};`
const indexReplies = `INSERT INTO project_chat_history (${columns})
  SELECT NEW.group_id,${thread},'reply:'||json_extract(value,'$.operationId'),NEW.id,
    json_extract(value,'$.botId'),json_extract(value,'$.botName'),
    coalesce(json_extract(value,'$.reply'),'') ||
      CASE WHEN coalesce(json_extract(value,'$.answer'),'') <> '' AND
        instr(coalesce(json_extract(value,'$.reply'),''),json_extract(value,'$.answer')) = 0
        THEN (CASE WHEN coalesce(json_extract(value,'$.reply'),'')='' THEN '' ELSE char(10) END)||json_extract(value,'$.answer') ELSE '' END,
    coalesce(json_extract(value,'$.replyAt'),json_extract(NEW.record,'$.createdAt')),'[]'
  FROM json_each(NEW.record,'$.turns')
  WHERE (coalesce(json_extract(value,'$.reply'),'')<>'' OR coalesce(json_extract(value,'$.answer'),'')<>'')
  ${save};`
const pruneReplies = `DELETE FROM project_chat_history WHERE post_id=NEW.id AND entry_id<>post_id
  AND entry_id NOT IN (SELECT 'reply:'||json_extract(value,'$.operationId') FROM json_each(NEW.record,'$.turns')
    WHERE (coalesce(json_extract(value,'$.reply'),'')<>'' OR coalesce(json_extract(value,'$.answer'),'')<>''));`

const trigramDatabases = new WeakSet<Database>()

export function ensureProjectChatHistory(db: Database): void {
  db.exec('SAVEPOINT project_chat_history_schema')
  try {
    installProjectChatHistory(db)
    db.exec('RELEASE project_chat_history_schema')
  } catch (error) {
    db.exec('ROLLBACK TO project_chat_history_schema; RELEASE project_chat_history_schema')
    trigramDatabases.delete(db)
    throw error
  }
}

function installProjectChatHistory(db: Database): void {
  const installed = db
    .prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='project_chat_history'"
    )
    .get()

  db.exec(`CREATE TABLE IF NOT EXISTS project_chat_history (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL, thread_id TEXT NOT NULL,
    entry_id TEXT NOT NULL, post_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL,
    body TEXT NOT NULL, at INTEGER NOT NULL, attachments TEXT NOT NULL,
    UNIQUE(group_id,thread_id,entry_id));
    CREATE INDEX IF NOT EXISTS project_history_room ON project_chat_history(group_id,thread_id,seq);
    CREATE INDEX IF NOT EXISTS project_history_post ON project_chat_history(post_id);
    CREATE TRIGGER IF NOT EXISTS project_history_new AFTER INSERT ON bot_group_messages WHEN ${projectPost}
      BEGIN ${indexPost} ${indexReplies} END;
    CREATE TRIGGER IF NOT EXISTS project_history_edit AFTER UPDATE OF record ON bot_group_messages WHEN ${projectPost}
      BEGIN ${indexPost} ${pruneReplies} ${indexReplies} END;
    CREATE TRIGGER IF NOT EXISTS project_history_remove AFTER DELETE ON bot_group_messages
      BEGIN DELETE FROM project_chat_history WHERE post_id=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS project_history_adopt AFTER UPDATE OF record ON bot_groups
      WHEN json_extract(OLD.record,'$.projectId') IS NULL AND json_extract(NEW.record,'$.projectId') IS NOT NULL
      BEGIN UPDATE bot_group_messages SET record=record WHERE group_id=NEW.id; END;`)
  if (!installed) {
    db.exec(
      "UPDATE bot_group_messages SET record=record WHERE group_id IN (SELECT id FROM bot_groups WHERE json_extract(record,'$.projectId') IS NOT NULL)"
    )
  }
  if (trigramDatabases.has(db)) {
    return
  }
  const indexed = db
    .prepare(
      "SELECT 1 AS present FROM sqlite_master WHERE type='table' AND name='project_chat_fts'"
    )
    .get()
  try {
    db.exec(
      "CREATE VIRTUAL TABLE IF NOT EXISTS project_chat_fts USING fts5(body, content='project_chat_history', content_rowid='seq', tokenize='trigram')"
    )
  } catch (error) {
    if (error instanceof Error && /no such (?:module|tokenizer)/i.test(error.message)) {
      return
    }
    throw error
  }
  db.exec(`CREATE TRIGGER IF NOT EXISTS project_chat_fts_add AFTER INSERT ON project_chat_history BEGIN
    INSERT INTO project_chat_fts(rowid,body) VALUES(NEW.seq,NEW.body); END;
    CREATE TRIGGER IF NOT EXISTS project_chat_fts_remove AFTER DELETE ON project_chat_history BEGIN
    INSERT INTO project_chat_fts(project_chat_fts,rowid,body) VALUES('delete',OLD.seq,OLD.body); END;
    CREATE TRIGGER IF NOT EXISTS project_chat_fts_change AFTER UPDATE OF body ON project_chat_history WHEN OLD.body<>NEW.body BEGIN
    INSERT INTO project_chat_fts(project_chat_fts,rowid,body) VALUES('delete',OLD.seq,OLD.body);
    INSERT INTO project_chat_fts(rowid,body) VALUES(NEW.seq,NEW.body); END;`)
  if (!indexed || !installed) {
    db.exec("INSERT INTO project_chat_fts(project_chat_fts) VALUES('rebuild')")
  }
  trigramDatabases.add(db)
}

const summarySize = 320
const detailSize = 12_000

export function readProjectChatHistory(
  db: Database,
  groupId: string,
  threadId: string | undefined,
  query: ProjectChatHistoryQuery
): ProjectChatHistoryPage {
  if (!query.messageId && (query.category || query.senderKind)) {
    return readProjectChatLibrary(db, groupId, threadId, query, trigramDatabases.has(db))
  }
  const room = [groupId, threadId ?? '']
  const where = 'group_id=? AND thread_id=?'
  const needle = query.query?.trim() ?? ''
  const window = `SELECT seq,entry_id,post_id,author_id,author_name,at,attachments,length(body) AS size,
    substr(body, clip+1, ?) AS excerpt,clip FROM (`
  const pageSize = 20
  const before = query.before ?? Number.MAX_SAFE_INTEGER
  let rows: Record<string, unknown>[]
  let nextBefore: number | null = null
  if (query.messageId) {
    const anchor = db
      .prepare(`SELECT seq FROM project_chat_history WHERE ${where} AND entry_id=?`)
      .get(...room, query.messageId)
    if (!anchor) {
      return { entries: [], nextBefore: null }
    }
    const seq = Number(anchor.seq)
    const project =
      'seq,entry_id,post_id,author_id,author_name,at,attachments,body,CASE WHEN seq=? THEN ? ELSE 0 END AS clip'
    const older = db
      .prepare(
        `${window}SELECT ${project} FROM project_chat_history WHERE ${where} AND seq<=? ORDER BY seq DESC LIMIT 3) ORDER BY seq`
      )
      .all(detailSize, seq, query.offset ?? 0, ...room, seq)
    const newer = db
      .prepare(
        `${window}SELECT ${project} FROM project_chat_history WHERE ${where} AND seq>? ORDER BY seq LIMIT 2) ORDER BY seq`
      )
      .all(summarySize, seq, 0, ...room, seq)
    rows = [...older, ...newer]
  } else {
    // Limit both the reply and the work per request, including no-match scans of long rooms.
    const { floor, hasOlder } = projectChatScanWindow(db, groupId, threadId, before)
    const trigram = trigramDatabases.has(db) && [...needle].length >= 3 && !needle.includes('\0')
    const keywordIndex = trigram
      ? 'AND seq IN (SELECT rowid FROM project_chat_fts WHERE project_chat_fts MATCH ? AND rowid>=? AND rowid<?)'
      : ''
    rows = db
      .prepare(`${window}SELECT seq,entry_id,post_id,author_id,author_name,at,attachments,body,
      max(0,instr(lower(body),lower(?))-65) AS clip FROM project_chat_history
      WHERE ${where} AND seq<? AND seq>=? AND (?='' OR author_id=?)
      AND at>=? AND at<=? ${keywordIndex} AND instr(lower(body),lower(?))>0 ORDER BY seq DESC LIMIT ?) ORDER BY seq DESC`)
      .all(
        summarySize,
        needle,
        ...room,
        before,
        floor,
        query.author ?? '',
        query.author ?? '',
        query.since ?? 0,
        query.until ?? Number.MAX_SAFE_INTEGER,
        ...(trigram ? [`"${needle.replaceAll('"', '""')}"`, floor, before] : []),
        needle,
        pageSize + 1
      )
    if (rows.length > pageSize) {
      rows.pop()
      nextBefore = Number(rows.at(-1)?.seq)
    } else if (hasOlder) {
      nextBefore = floor
    }
  }
  const entries: ProjectChatHistoryEntry[] = rows.map((row) => {
    const names: unknown = JSON.parse(String(row.attachments))
    return {
      id: String(row.entry_id),
      messageId: String(row.post_id),
      sequence: Number(row.seq),
      authorId: String(row.author_id),
      authorName: String(row.author_name),
      text: String(row.excerpt),
      createdAt: Number(row.at),
      length: Number(row.size),
      offset: Number(row.clip),
      attachments: Array.isArray(names)
        ? names.filter((name): name is string => typeof name === 'string')
        : []
    }
  })
  return { entries, nextBefore }
}
