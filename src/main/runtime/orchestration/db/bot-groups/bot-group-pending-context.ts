import type { OrchestrationDbConnection } from '../orchestration-db'

export function getBotGroupPendingContext(
  this: OrchestrationDbConnection,
  operationId: string
): string | null {
  const row = this.db
    .prepare(
      'SELECT context FROM project_chat_pending WHERE operation_id = ? UNION ALL SELECT context FROM bot_group_pending WHERE operation_id = ? LIMIT 1'
    )
    .get(operationId, operationId)
  return row ? String(row.context) : null
}

export function markBotGroupOperationsDelivered(
  this: OrchestrationDbConnection,
  operationIds: readonly string[]
): void {
  const remove = this.db.prepare('DELETE FROM bot_group_pending WHERE operation_id = ?')
  const removeTask = this.db.prepare('DELETE FROM project_chat_pending WHERE operation_id = ?')
  for (const operationId of operationIds) {
    remove.run(operationId)
    removeTask.run(operationId)
  }
}
