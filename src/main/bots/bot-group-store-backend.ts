import type Database from '../sqlite/sync-database'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  deleteBotGroup,
  ensureBotGroupTables,
  getBotGroup,
  listBotGroupListing,
  listBotGroups,
  listLegacyBotGroups,
  putBotGroup,
  runBotGroupTransaction,
  setBotGroupLatest,
  setBotGroupSidebarOrder,
  type BotGroupStoreDbMethods
} from '../runtime/orchestration/db/bot-groups/bot-group-store-db'
import {
  appendBotGroupMessage,
  bindBotGroupWorker,
  findBotGroupMailLine,
  getBotGroupMessage,
  getBotGroupOperationMessage,
  getBotGroupPendingContext,
  getBotGroupRemoteAskMessage,
  getBotGroupWorkerOperation,
  listBotGroupMessages,
  listBotGroupRoomMessages,
  listPendingBotGroupTurns,
  markBotGroupOperationsDelivered,
  retargetBotGroupMessage,
  updateBotGroupMessage
} from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import {
  deleteBotGroupReplyIntent,
  hasBotGroupMailReplyWake,
  listBotGroupReplyIntents,
  listBotGroupRoomReplyWakes,
  postBotGroupReply,
  reserveBotGroupReplyIntent,
  storedBotGroupReplyOrder
} from '../runtime/orchestration/db/bot-groups/bot-group-posted-replies-db'
import {
  getBotGroupSubWorktreeMerge,
  listBotGroupSubWorktreeMerges,
  listPendingBotGroupSubWorktreeMerges,
  putBotGroupSubWorktreeMerge
} from '../runtime/orchestration/db/bot-groups/bot-group-subworktree-merges-db'

type BotGroupStoreBackendKeys =
  | 'ensureBotGroupTables'
  | 'listBotGroups'
  | 'listBotGroupListing'
  | 'setBotGroupSidebarOrder'
  | 'setBotGroupLatest'
  | 'listLegacyBotGroups'
  | 'getBotGroup'
  | 'putBotGroup'
  | 'deleteBotGroup'
  | 'listBotGroupMessages'
  | 'listBotGroupRoomMessages'
  | 'listBotGroupRoomReplyWakes'
  | 'postBotGroupReply'
  | 'reserveBotGroupReplyIntent'
  | 'deleteBotGroupReplyIntent'
  | 'listBotGroupReplyIntents'
  | 'storedBotGroupReplyOrder'
  | 'hasBotGroupMailReplyWake'
  | 'getBotGroupMessage'
  | 'getBotGroupRemoteAskMessage'
  | 'getBotGroupOperationMessage'
  | 'appendBotGroupMessage'
  | 'retargetBotGroupMessage'
  | 'bindBotGroupWorker'
  | 'getBotGroupWorkerOperation'
  | 'listPendingBotGroupTurns'
  | 'getBotGroupPendingContext'
  | 'markBotGroupOperationsDelivered'
  | 'runBotGroupTransaction'
  | 'updateBotGroupMessage'
  | 'findBotGroupMailLine'
  | 'putBotGroupSubWorktreeMerge'
  | 'getBotGroupSubWorktreeMerge'
  | 'listBotGroupSubWorktreeMerges'
  | 'listPendingBotGroupSubWorktreeMerges'

export type BotGroupStoreBackend = {
  [K in BotGroupStoreBackendKeys]: OmitThisParameter<BotGroupStoreDbMethods[K]>
}

function isBotGroupStoreBackend(
  source: OrchestrationDb | Database | BotGroupStoreBackend
): source is BotGroupStoreBackend {
  return 'ensureBotGroupTables' in source && typeof source.ensureBotGroupTables === 'function'
}

function createRawDatabaseBackend(db: Database): BotGroupStoreBackend {
  const conn = { db }
  return {
    ensureBotGroupTables: () => ensureBotGroupTables.call(conn),
    listBotGroups: () => listBotGroups.call(conn),
    listBotGroupListing: () => listBotGroupListing.call(conn),
    setBotGroupSidebarOrder: (groupId, sidebarOrder) =>
      setBotGroupSidebarOrder.call(conn, groupId, sidebarOrder),
    setBotGroupLatest: (groupId, latest, order) =>
      setBotGroupLatest.call(conn, groupId, latest, order),
    listLegacyBotGroups: () => listLegacyBotGroups.call(conn),
    getBotGroup: (id) => getBotGroup.call(conn, id),
    putBotGroup: (group) => putBotGroup.call(conn, group),
    deleteBotGroup: (groupId) => deleteBotGroup.call(conn, groupId),
    listBotGroupMessages: (groupId, limit, beforeSequence) =>
      listBotGroupMessages.call(conn, groupId, limit, beforeSequence),
    listBotGroupRoomMessages: (groupId, threadId, limit, beforeSequence) =>
      listBotGroupRoomMessages.call(conn, groupId, threadId, limit, beforeSequence),
    listBotGroupRoomReplyWakes: (...args) => listBotGroupRoomReplyWakes.call(conn, ...args),
    reserveBotGroupReplyIntent: (intent) => reserveBotGroupReplyIntent.call(conn, intent),
    deleteBotGroupReplyIntent: (order) => deleteBotGroupReplyIntent.call(conn, order),
    listBotGroupReplyIntents: (order) => listBotGroupReplyIntents.call(conn, order),
    storedBotGroupReplyOrder: () => storedBotGroupReplyOrder.call(conn),
    hasBotGroupMailReplyWake: (sessionId) => hasBotGroupMailReplyWake.call(conn, sessionId),
    postBotGroupReply: (message, operationId, order) =>
      postBotGroupReply.call(conn, message, operationId, order),
    getBotGroupMessage: (id) => getBotGroupMessage.call(conn, id),
    getBotGroupRemoteAskMessage: (requestId) => getBotGroupRemoteAskMessage.call(conn, requestId),
    getBotGroupOperationMessage: (operationId) =>
      getBotGroupOperationMessage.call(conn, operationId),
    appendBotGroupMessage: (message, contexts) =>
      appendBotGroupMessage.call(conn, message, contexts),
    retargetBotGroupMessage: (messageId, operationId) =>
      retargetBotGroupMessage.call(conn, messageId, operationId),
    bindBotGroupWorker: (dispatchId, operationId) =>
      bindBotGroupWorker.call(conn, dispatchId, operationId),
    getBotGroupWorkerOperation: (dispatchId) => getBotGroupWorkerOperation.call(conn, dispatchId),
    listPendingBotGroupTurns: (projectOnly) => listPendingBotGroupTurns.call(conn, projectOnly),
    getBotGroupPendingContext: (operationId) => getBotGroupPendingContext.call(conn, operationId),
    markBotGroupOperationsDelivered: (operationIds) =>
      markBotGroupOperationsDelivered.call(conn, operationIds),
    runBotGroupTransaction: (work) => runBotGroupTransaction.call(conn, work),
    updateBotGroupMessage: (message) => updateBotGroupMessage.call(conn, message),
    findBotGroupMailLine: (sessionId, mailId) => findBotGroupMailLine.call(conn, sessionId, mailId),
    putBotGroupSubWorktreeMerge: (entry) => putBotGroupSubWorktreeMerge.call(conn, entry),
    getBotGroupSubWorktreeMerge: (id) => getBotGroupSubWorktreeMerge.call(conn, id),
    listBotGroupSubWorktreeMerges: (groupId, status) =>
      listBotGroupSubWorktreeMerges.call(conn, groupId, status),
    listPendingBotGroupSubWorktreeMerges: (groupId) =>
      listPendingBotGroupSubWorktreeMerges.call(conn, groupId)
  }
}

export function resolveBotGroupStoreBackend(
  source: OrchestrationDb | Database | BotGroupStoreBackend
): BotGroupStoreBackend {
  if (isBotGroupStoreBackend(source)) {
    return source
  }
  return createRawDatabaseBackend(source)
}
