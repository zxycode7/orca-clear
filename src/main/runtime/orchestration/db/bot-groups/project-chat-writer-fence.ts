import type { OrchestrationDbConnection } from '../orchestration-db'

export function installProjectChatWriterFence({ db }: OrchestrationDbConnection): void {
  const project =
    "EXISTS (SELECT 1 FROM bot_groups g WHERE g.id=NEW.group_id AND json_type(g.record,'$.projectId')='text')"
  db.exec(`CREATE TABLE IF NOT EXISTS project_chat_pending (
    operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, context TEXT NOT NULL);
   CREATE TRIGGER IF NOT EXISTS project_chat_reject_group_downgrade BEFORE UPDATE OF record ON bot_groups
    WHEN json_type(OLD.record,'$.projectId')='text' AND json_extract(NEW.record,'$.projectId') IS NOT json_extract(OLD.record,'$.projectId')
    BEGIN SELECT RAISE(ABORT,'Project chat requires a project-aware client'); END;
   CREATE TRIGGER IF NOT EXISTS project_chat_reject_legacy_post BEFORE INSERT ON bot_group_messages
    WHEN ${project} AND json_extract(NEW.record,'$.taskId') IS NOT NEW.group_id
    BEGIN SELECT RAISE(ABORT,'Post through the project task chat'); END;
   CREATE TRIGGER IF NOT EXISTS project_chat_reject_legacy_edit BEFORE UPDATE OF record ON bot_group_messages
    WHEN OLD.record<>NEW.record AND ${project} AND json_extract(NEW.record,'$._projectWriter') IS NOT 1
    BEGIN SELECT RAISE(ABORT,'Update through the project task chat'); END;
   CREATE TRIGGER IF NOT EXISTS project_chat_preserve_history BEFORE DELETE ON bot_groups
    WHEN json_type(OLD.record,'$.projectId')='text'
    BEGIN SELECT RAISE(ABORT,'Archive the project chat to preserve its history and workspace'); END;`)
}

/** Old rooms have no single project root; only cut over after existing legacy admissions can no longer write. */
export function assertLegacyGroupReadyForAdoption(
  { db }: OrchestrationDbConnection,
  groupId: string
): void {
  const pending = db
    .prepare('SELECT 1 FROM bot_group_pending WHERE group_id=? LIMIT 1')
    .get(groupId)
  const unfinished = db
    .prepare(`SELECT 1 FROM bot_group_messages m,json_each(m.record,'$.turns') t
    WHERE m.group_id=? AND json_type(t.value,'$.reply') IS NULL AND json_type(t.value,'$.error') IS NULL
    AND coalesce(json_extract(t.value,'$.revoked'),0)=0 LIMIT 1`)
    .get(groupId)
  if (pending || unfinished) {
    throw new Error('Finish or reconcile pending group work before assigning a project.')
  }
}
