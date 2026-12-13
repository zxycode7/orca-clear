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

export const SUB_WORKTREE_MERGE_STATUSES = [
  'active',
  'queued-merge',
  'merging',
  'merged',
  'conflict',
  'abandoned'
] as const

export const SubWorktreeMergeStatusSchema = lazyZodSchema(() => z.enum(SUB_WORKTREE_MERGE_STATUSES))

export type SubWorktreeMergeStatus = z.infer<typeof SubWorktreeMergeStatusSchema>

export const SubWorktreeMergeEntrySchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    groupId: z.string().min(1),
    planId: z.string().min(1),
    itemId: z.string().min(1),
    operationId: z.string().min(1),
    workspaceId: z.string().min(1).optional(),
    round: z.number().int().positive().optional(),
    topologyOrder: z.number().int().nonnegative().optional(),
    branch: z.string().min(1),
    worktreePath: z.string().min(1),
    baseCommit: z.string().min(1),
    headCommit: z.string().min(1).optional(),
    status: SubWorktreeMergeStatusSchema,
    mergedCommit: z.string().min(1).optional(),
    conflictBaseCommit: z.string().min(1).optional(),
    conflictFiles: z.array(z.string().min(1)).optional(),
    conflictReason: z.string().min(1).optional(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative()
  })
)

export type SubWorktreeMergeEntry = z.infer<typeof SubWorktreeMergeEntrySchema>
