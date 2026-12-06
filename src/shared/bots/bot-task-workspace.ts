import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const BotTaskRunWorkspace = lazyZodSchema(() =>
  z.object({ workspaceId: z.string().min(1), path: z.string().min(1) })
)

export const BotTaskWorkspaceSchema = lazyZodSchema(() => {
  const binding = BotTaskRunWorkspace.extend({
    repoId: z.string().min(1),
    hostId: z.string().min(1)
  })
  return z.discriminatedUnion('kind', [
    binding.extend({
      kind: z.literal('git'),
      branch: z.string().min(1),
      baseRef: z.string().min(1).optional(),
      baseCommit: z.string().min(1)
    }),
    binding.extend({ kind: z.literal('folder'), sourcePath: z.string().min(1) })
  ])
})

export type BotTaskWorkspace = z.infer<typeof BotTaskWorkspaceSchema>
export const BotGroupAdoptProject = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    revision: z.number().int().positive(),
    projectId: z.string().min(1),
    projectHostId: z.string().min(1).optional()
  })
)
export const BotTaskWorkspaceChanges = lazyZodSchema(() =>
  z.object({ groupId: z.string().min(1), after: z.string().min(1).max(32_768).optional() })
)

export type BotTaskFolderChange = {
  path: string
  kind: 'added' | 'modified' | 'deleted'
  applyRevision?: string
  conflict: boolean
}

export const BotTaskApplyFolderChange = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    path: z.string().min(1).max(32768),
    revision: z.string().regex(/^[0-9a-f]{64}$/)
  })
)
