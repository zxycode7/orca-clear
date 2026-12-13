import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const NEEDS_YOU_KINDS = [
  'clarification-or-approval',
  'agenda-draft',
  'decision-required',
  'evidence-ready'
] as const

export type NeedsYouKind = (typeof NEEDS_YOU_KINDS)[number]
export type NeedsYouPriority = 1 | 2 | 3 | 4

export const NEEDS_YOU_PRIORITY_BY_KIND: Readonly<Record<NeedsYouKind, NeedsYouPriority>> = {
  'clarification-or-approval': 1,
  'agenda-draft': 2,
  'decision-required': 3,
  'evidence-ready': 4
}

export const DEFAULT_OFFLINE_HOST_BADGE = 'Host offline · Read-only'

export const NeedsYouKindSchema = lazyZodSchema(() => z.enum(NEEDS_YOU_KINDS))

export const NeedsYouPrioritySchema = lazyZodSchema(() =>
  z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
)

export const NeedsYouHostStatusSchema = lazyZodSchema(() =>
  z.discriminatedUnion('state', [
    z.object({
      hostId: z.string().min(1).max(160),
      hostLabel: z.string().min(1).max(160).optional(),
      state: z.literal('online'),
      readOnly: z.literal(false),
      syncedAt: z.number().int().nonnegative()
    }),
    z.object({
      hostId: z.string().min(1).max(160),
      hostLabel: z.string().min(1).max(160).optional(),
      state: z.literal('offline'),
      readOnly: z.literal(true),
      badge: z.string().min(1).max(120),
      lastSyncedAt: z.number().int().nonnegative().optional()
    })
  ])
)

export const NeedsYouItemSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(512),
    hostId: z.string().min(1).max(160),
    projectId: z.string().min(1).max(160),
    projectName: z.string().min(1).max(200),
    groupId: z.string().min(1).max(160),
    groupName: z.string().min(1).max(200),
    threadId: z.string().min(1).max(160).optional(),
    kind: NeedsYouKindSchema,
    priority: NeedsYouPrioritySchema,
    title: z.string().min(1).max(240),
    summary: z.string().max(1200),
    actorName: z.string().min(1).max(160).optional(),
    sourceMessageId: z.string().min(1).max(200),
    planId: z.string().min(1).max(200).optional(),
    bundleId: z.string().min(1).max(200).optional(),
    sessionId: z.string().min(1).max(200).optional(),
    promptItemId: z.string().min(1).max(200).optional(),
    promptKind: z.enum(['approval', 'question']).optional(),
    readOnly: z.literal(true).optional(),
    offlineBadge: z.string().min(1).max(120).optional(),
    createdAt: z.number().int().nonnegative()
  })
)

export const NeedsYouCountsByKindSchema = lazyZodSchema(() =>
  z.object({
    'clarification-or-approval': z.number().int().nonnegative(),
    'agenda-draft': z.number().int().nonnegative(),
    'decision-required': z.number().int().nonnegative(),
    'evidence-ready': z.number().int().nonnegative()
  })
)

export const NeedsYouFeedResponseSchema = lazyZodSchema(() =>
  z.object({
    items: z.array(NeedsYouItemSchema),
    totalCount: z.number().int().nonnegative(),
    countsByKind: NeedsYouCountsByKindSchema,
    hosts: z.array(NeedsYouHostStatusSchema),
    generatedAt: z.number().int().nonnegative()
  })
)

export const NeedsYouListParamsSchema = lazyZodSchema(() =>
  z.object({
    projectId: z.string().min(1).max(160).optional(),
    groupId: z.string().min(1).max(160).optional(),
    kinds: z.array(NeedsYouKindSchema).min(1).max(NEEDS_YOU_KINDS.length).optional(),
    limit: z.number().int().min(1).max(500).optional()
  })
)

export type NeedsYouHostStatus = z.infer<typeof NeedsYouHostStatusSchema>
export type NeedsYouItem = z.infer<typeof NeedsYouItemSchema>
export type NeedsYouCountsByKind = z.infer<typeof NeedsYouCountsByKindSchema>
export type NeedsYouFeedResponse = z.infer<typeof NeedsYouFeedResponseSchema>
export type NeedsYouListParams = z.infer<typeof NeedsYouListParamsSchema>

export function needsYouPriorityForKind(kind: NeedsYouKind): NeedsYouPriority {
  return NEEDS_YOU_PRIORITY_BY_KIND[kind]
}

export function buildNeedsYouItemId(input: {
  hostId: string
  groupId: string
  kind: NeedsYouKind
  sourceId: string
}): string {
  return `${input.hostId}:${input.groupId}:${input.kind}:${input.sourceId}`
}

function compareLexical(left: string, right: string): number {
  if (left < right) {
    return -1
  }
  return left > right ? 1 : 0
}

/** Deterministic order: priority ASC, createdAt ASC, id ASC. */
export function compareNeedsYouItems(
  left: Pick<NeedsYouItem, 'priority' | 'createdAt' | 'id'>,
  right: Pick<NeedsYouItem, 'priority' | 'createdAt' | 'id'>
): number {
  if (left.priority !== right.priority) {
    return left.priority - right.priority
  }
  if (left.createdAt !== right.createdAt) {
    return left.createdAt - right.createdAt
  }
  return compareLexical(left.id, right.id)
}

export function sortNeedsYouItems<T extends Pick<NeedsYouItem, 'priority' | 'createdAt' | 'id'>>(
  items: readonly T[]
): T[] {
  return [...items].sort(compareNeedsYouItems)
}

export function countNeedsYouItemsByKind(
  items: readonly Pick<NeedsYouItem, 'kind'>[]
): NeedsYouCountsByKind {
  const counts: NeedsYouCountsByKind = {
    'clarification-or-approval': 0,
    'agenda-draft': 0,
    'decision-required': 0,
    'evidence-ready': 0
  }
  for (const item of items) {
    counts[item.kind] += 1
  }
  return counts
}
