export const BOT_TASK_RUN_PREFIX = 'bot-group-member-run-'
export const READ_ONLY_RUN = `${BOT_TASK_RUN_PREFIX}ro-`
export const READ_ONLY_MEMBER_PREFIX = 'bot-group-member-ro-'

export function projectChatRunSessionId(operationId: string, readOnly: boolean): string {
  return (readOnly ? READ_ONLY_RUN : BOT_TASK_RUN_PREFIX) + operationId
}

export function projectChatRunOperation(sessionId: string): string | null {
  if (sessionId.startsWith(READ_ONLY_RUN)) {
    return sessionId.slice(READ_ONLY_RUN.length)
  }
  return sessionId.startsWith(BOT_TASK_RUN_PREFIX)
    ? sessionId.slice(BOT_TASK_RUN_PREFIX.length)
    : null
}

export function isReadOnlyProjectChatSession(sessionId: string): boolean {
  return sessionId.startsWith(READ_ONLY_RUN) || sessionId.startsWith(READ_ONLY_MEMBER_PREFIX)
}
