import { BotTaskRunWorkspace } from './bot-task-workspace'
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ProjectChatHistory = lazyZodSchema(() => {
  const optionalId = z.string().min(1).max(1024).optional()
  const optionalNumber = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional()
  return z
    .object({
      groupId: optionalId,
      threadId: optionalId,
      sessionId: optionalId,
      sessionProof: z.string().length(64).optional(),
      query: z.string().trim().min(1).max(256).optional(),
      author: optionalId,
      senderKind: z.enum(['human', 'bot']).optional(),
      category: z.enum(['all', 'message', 'file', 'link', 'delivery']).optional(),
      since: optionalNumber,
      until: optionalNumber,
      before: optionalNumber,
      messageId: optionalId,
      offset: optionalNumber
    })
    .strict()
})

export type ProjectChatHistoryQuery = z.infer<typeof ProjectChatHistory>
export const ProjectChatHistoryPageSchema = lazyZodSchema(() =>
  z.object({
    entries: z.array(
      z.object({
        id: z.string(),
        messageId: z.string(),
        sequence: z.number().int().nonnegative(),
        authorId: z.string(),
        authorName: z.string(),
        automated: z.literal(true).optional(),
        deliverySubject: z.string().optional(),
        text: z.string(),
        createdAt: z.number(),
        length: z.number().int().nonnegative(),
        offset: z.number().int().nonnegative(),
        attachments: z.array(z.string()),
        workspace: BotTaskRunWorkspace.optional(),
        resources: z
          .array(
            z.object({
              kind: z.enum(['file', 'link', 'delivery']),
              label: z.string(),
              target: z.string().optional(),
              commit: z.string().optional()
            })
          )
          .optional()
      })
    ),
    nextBefore: z.number().int().nonnegative().nullable()
  })
)
export type ProjectChatHistoryPage = z.infer<typeof ProjectChatHistoryPageSchema>
export type ProjectChatHistoryEntry = ProjectChatHistoryPage['entries'][number]

export type ProjectChatResource = NonNullable<ProjectChatHistoryEntry['resources']>[number]
