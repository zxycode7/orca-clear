import {
  BotGroupCreate,
  BotGroupRead,
  BotGroupSend,
  BotGroupUpdate,
  BotGroupStop,
  BotGroupDelete,
  BotGroupNewThread,
  BotGroupRenameThread,
  BotGroupReorder
} from '../../../../shared/bots/bot-group'
import { ProjectChatHistory } from '../../../../shared/bots/project-chat-history'
import { projectChatHistoryForCaller } from '../../../bots/project-chat-history-access'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import {
  BotGroupAdoptProject,
  BotTaskApplyFolderChange,
  BotTaskWorkspaceChanges
} from '../../../../shared/bots/bot-task-workspace'
import { adoptGroupProject } from '../../../bots/bot-group-project-adoption'
import {
  applySelectedTaskChange,
  taskFolderChanges,
  taskWorkspaceStatus
} from '../../../bots/bot-task-workspace'
import { defineMethod, type RpcContext } from '../core'
import { BOT_GROUP_AGENDA_METHODS } from './bot-group-agenda'

/** Rooms are run by their human owner, on the desktop or a paired device. */
export function assertBotGroupOwner(context: Pick<RpcContext, 'caller'>): void {
  if (
    context.caller?.kind === 'desktop' ||
    (context.caller?.kind === 'paired-device' && !context.caller.agent)
  ) {
    return
  }
  throw new Error(
    'Use the group chat as its human owner. Bots use the explicit question or handoff action.'
  )
}

/** Bots on other computers join or leave only from this computer's own window. */
function assertRemoteRosterCaller(
  context: Pick<RpcContext, 'caller' | 'runtime'>,
  remoteBots: readonly unknown[] | undefined
): void {
  if (remoteBots !== undefined && context.caller?.kind !== 'desktop') {
    throw new Error(
      `To add or remove bots from other computers, use ${context.runtime.readMachineName()}.`
    )
  }
}

export const BOT_GROUP_METHODS = [
  defineMethod({
    name: 'bots.groups.applyFolderChange',
    permission: 'workspace',
    params: BotTaskApplyFolderChange,
    handler: async ({ groupId, path, revision }, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const group = runtimeBotGroups(context.runtime).store.get(groupId)
      await applySelectedTaskChange(context.runtime, groupId, group.taskWorkspace, path, revision)
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.workspaceStatus',
    permission: 'workspace',
    params: BotGroupDelete,
    handler: async ({ groupId }, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const group = runtimeBotGroups(context.runtime).store.get(groupId)
      return taskWorkspaceStatus(context.runtime, groupId, group.taskWorkspace)
    }
  }),
  defineMethod({
    name: 'bots.groups.adoptProject',
    permission: 'workspace',
    params: BotGroupAdoptProject,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return { group: await adoptGroupProject(runtimeBotGroups(context.runtime), params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.history',
    permission: 'workspace',
    params: ProjectChatHistory,
    handler: projectChatHistoryForCaller
  }),
  defineMethod({
    name: 'bots.groups.workspaceChanges',
    permission: 'workspace',
    params: BotTaskWorkspaceChanges,
    handler: async ({ groupId, after }, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const group = runtimeBotGroups(context.runtime).store.get(groupId)
      return taskFolderChanges(context.runtime, groupId, group.taskWorkspace, after)
    }
  }),
  defineMethod({
    name: 'bots.groups.list',
    permission: 'workspace',
    params: null,
    handler: (_params, context) => {
      const { runtime, caller } = context
      const groups = runtime.bots.enabled() ? runtimeBotGroups(runtime).store.listing() : []
      const owner =
        caller?.kind === 'desktop' || (caller?.kind === 'paired-device' && !caller.agent)
      return { groups: owner ? groups : groups.filter((group) => !group.projectId) }
    }
  }),
  defineMethod({
    name: 'bots.groups.create',
    permission: 'workspace',
    params: BotGroupCreate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).create(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.update',
    permission: 'workspace',
    params: BotGroupUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      return { group: await runtimeBotGroups(context.runtime).update(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.reorder',
    permission: 'workspace',
    params: BotGroupReorder,
    handler: (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = runtimeBotGroups(context.runtime)
      groups.store.get(params.groupId)
      groups.store.setSidebarOrder(params.groupId, params.sidebarOrder)
      groups.changed()
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.read',
    permission: 'workspace',
    params: BotGroupRead,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return runtimeBotGroups(context.runtime).read(
        params.groupId,
        params.beforeSequence,
        params.threadId,
        params.replyRefresh
      )
    }
  }),
  defineMethod({
    name: 'bots.groups.send',
    permission: 'workspace',
    params: BotGroupSend,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return {
        message: await runtimeBotGroups(context.runtime).send(params, {
          local: context.caller?.kind === 'desktop'
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.stop',
    permission: 'workspace',
    params: BotGroupStop,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      return runtimeBotGroups(context.runtime).stop(params.groupId, params.botId, params.threadId)
    }
  }),
  defineMethod({
    name: 'bots.groups.newThread',
    permission: 'workspace',
    params: BotGroupNewThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return runtimeBotGroups(context.runtime).newThread(params.groupId)
    }
  }),
  defineMethod({
    name: 'bots.groups.renameThread',
    permission: 'workspace',
    params: BotGroupRenameThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      return { group: await runtimeBotGroups(context.runtime).renameThread(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.delete',
    permission: 'workspace',
    params: BotGroupDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      await runtimeBotGroups(context.runtime).delete(params.groupId)
      return { deleted: true }
    }
  }),
  ...BOT_GROUP_AGENDA_METHODS
]
