import { ProjectAgendaSchema } from '../../../src/shared/bots/project-agenda'
import { BotAgentReadSchema } from '../../../src/shared/bot-types'
import { ProjectChatHistoryPageSchema } from '../../../src/shared/bots/project-chat-history'
import * as z from 'zod'
import {
  BotGroupSchema,
  BotGroupMessageSchema,
  BotGroupPostedReplySchema
} from '../../../src/shared/bots/bot-group-schema'
import { bindDeferredRpcOperation, defineRpcOperation } from '../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../transport/rpc/rpc-operation-result-reader'

export const groupList = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.list',
    method: 'bots.groups.list',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('groups', z.object({ groups: z.array(BotGroupSchema) }))
  })
)
export const groupRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.read',
    method: 'bots.groups.read',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'group',
      z.object({
        group: BotGroupSchema,
        messages: z.array(BotGroupMessageSchema),
        replies: z.array(BotGroupPostedReplySchema).optional(),
        agendas: z.array(z.object({ id: z.string(), agenda: ProjectAgendaSchema })).optional(),
        activeWorkerCount: z.number().int().nonnegative().optional(),
        activeSessions: z
          .array(
            z.object({
              botId: z.string(),
              agent: BotAgentReadSchema,
              sessionId: z.string(),
              memberSessionId: z.string(),
              operationId: z.string()
            })
          )
          .optional(),
        replyCursor: z.number().int().nonnegative().optional(),
        hasEarlier: z.boolean()
      })
    )
  })
)
export const groupAdoptProject = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.adopt-project',
    method: 'bots.groups.adoptProject',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-adopted', z.object({ group: BotGroupSchema }))
  })
)
export const groupCreate = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.create',
    method: 'bots.groups.create',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-created', z.object({ group: BotGroupSchema }))
  })
)
export const groupUpdate = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.update',
    method: 'bots.groups.update',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-updated', z.object({ group: BotGroupSchema }))
  })
)
export const groupSend = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.send',
    method: 'bots.groups.send',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-sent', z.object({ message: BotGroupMessageSchema }))
  })
)
export const groupStop = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.stop',
    method: 'bots.groups.stop',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'group-stopped',
      z.object({
        results: z.array(
          z.object({ ok: z.boolean(), refusal: z.object({ message: z.string() }).optional() })
        )
      })
    )
  })
)
export const groupNewThread = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.new-thread',
    method: 'bots.groups.newThread',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'group-thread',
      z.object({ group: BotGroupSchema, threadId: z.string().min(1) })
    )
  })
)
/** A group's place among the Bots section's rows, as a drag on the desktop saves it. */
export const groupReorder = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.reorder',
    method: 'bots.groups.reorder',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-reordered', z.object({ ok: z.literal(true) }))
  })
)
export const groupDelete = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.delete',
    method: 'bots.groups.delete',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-deleted', z.object({}))
  })
)

/** What each bot is for, from its SOUL.md. */
export const botRoster = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.roster',
    method: 'bots.roster',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant(
      'roster',
      z.object({
        bots: z.array(z.object({ id: z.string(), specialty: z.string().nullable() }))
      })
    )
  })
)

export const groupHistory = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bot-groups.history',
    method: 'bots.groups.history',
    acceptance: 'require-result-or-throw-message',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('group-history', ProjectChatHistoryPageSchema)
  })
)
