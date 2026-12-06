import type { ProjectChatHistoryQuery } from '../../shared/bots/project-chat-history'
import { admitsProjectChatHistory } from '../runtime/agent-session/environment/project-chat-history-proof'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { InvalidArgumentError, type RpcContext } from '../runtime/rpc/core'
import { runtimeBotGroups } from './bot-group-runtime'

function historyScope(params: ProjectChatHistoryQuery, context: RpcContext) {
  const { caller, runtime } = context
  runtime.bots.assertEnabled()
  const groups = runtimeBotGroups(runtime)
  let { groupId, threadId } = params
  if (caller?.kind === 'local-cli') {
    if (
      groupId ||
      threadId ||
      !params.sessionId ||
      !params.sessionProof ||
      context.pairedDeviceId
    ) {
      throw new InvalidArgumentError('Use your current project chat to read its history.')
    }
    const record = getStructuredAgentSessionHost()?.deps.store.getRecord(params.sessionId)
    if (
      !record ||
      !admitsProjectChatHistory(record.lease, params.sessionProof, (id, token) =>
        runtime.signProjectChatHistory(id, token)
      )
    ) {
      throw new InvalidArgumentError('This project chat run is no longer active.')
    }
    const room = groups.store.memberOf(params.sessionId)
    if (!room?.group.projectId) {
      throw new InvalidArgumentError('Project chat membership required.')
    }
    groupId = room.group.id
    threadId = room.threadId
  } else if (caller?.kind !== 'desktop' && (caller?.kind !== 'paired-device' || caller.agent)) {
    throw new InvalidArgumentError('Project chat access required.')
  }
  if (!groupId || !groups.store.room(groupId, threadId).projectId) {
    throw new InvalidArgumentError('Project chat required.')
  }
  return { groupId, threadId }
}

export async function projectChatHistoryForCaller(
  params: ProjectChatHistoryQuery,
  context: RpcContext
) {
  const scope = historyScope(params, context)
  const { query, author, category, senderKind, since, until, before, messageId, offset } = params
  const page = await context.runtime.readProjectChatHistory({
    ...scope,
    query,
    author,
    category,
    senderKind,
    since,
    until,
    before,
    messageId,
    offset
  })
  // A membership or running grant may have ended while the worker held the read.
  const current = historyScope(params, context)
  if (current.groupId !== scope.groupId || current.threadId !== scope.threadId) {
    throw new InvalidArgumentError('Project chat membership changed.')
  }
  if (context.caller?.kind === 'local-cli' && page.entries.some((entry) => entry.workspace)) {
    return { ...page, entries: page.entries.map(({ workspace: _workspace, ...entry }) => entry) }
  }
  return page
}
