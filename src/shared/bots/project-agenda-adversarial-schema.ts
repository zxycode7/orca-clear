import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { SubWorktreeMergeStatusSchema } from './bot-task-workspace'

export const ADVERSARIAL_LENSES = [
  'architecture-correctness',
  'security-reliability',
  'spec-and-tests',
  'visual-ux'
] as const

export const AdversarialLensSchema = lazyZodSchema(() => z.enum(ADVERSARIAL_LENSES))

export const AdversarialVerdictSchema = lazyZodSchema(() =>
  z.enum(['approve', 'request-changes', 'abstain'])
)

export const ReviewFindingSeveritySchema = lazyZodSchema(() =>
  z.enum(['blocking', 'warning', 'nit'])
)

const AdversarialParticipantSchema = lazyZodSchema(() =>
  z.object({ id: z.string(), name: z.string(), session: z.string() })
)

export const AdversarialReviewerSchema = lazyZodSchema(() =>
  z.object({
    reviewerId: z.string().min(1).max(64),
    member: AdversarialParticipantSchema,
    lens: AdversarialLensSchema,
    agent: z.string().min(1).max(64),
    model: z.string().min(1).max(200).optional(),
    heterogeneous: z.boolean(),
    dispatch: z.string().optional(),
    reported: z.boolean().optional(),
    failed: z.boolean().optional(),
    verdict: AdversarialVerdictSchema.optional(),
    note: z.string().max(600).optional()
  })
)

export const ReviewFindingSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64),
    reviewerId: z.string().min(1).max(64),
    lens: AdversarialLensSchema,
    severity: ReviewFindingSeveritySchema,
    itemNumber: z.number().int().positive().optional(),
    filePath: z.string().min(1).max(400).optional(),
    lineStart: z.number().int().positive().optional(),
    lineEnd: z.number().int().positive().optional(),
    evidence: z.string().trim().min(10).max(1600),
    requiredFix: z.string().trim().min(1).max(1200).optional()
  })
)

export const ProjectAgendaAdversarialSchema = lazyZodSchema(() =>
  z.object({
    enabled: z.boolean(),
    reviewers: z.array(AdversarialReviewerSchema).max(3).default([]),
    findings: z.array(ReviewFindingSchema).max(128).default([]),
    passIndex: z.number().int().nonnegative().default(0)
  })
)

export const AgendaItemSubWorktreeSchema = lazyZodSchema(() =>
  z.object({
    branch: z.string().min(1).max(200),
    status: SubWorktreeMergeStatusSchema,
    mergedCommit: z.string().min(1).max(64).optional(),
    conflictFiles: z.array(z.string().min(1).max(400)).max(64).optional()
  })
)

export type AdversarialLens = z.infer<typeof AdversarialLensSchema>
export type AdversarialVerdict = z.infer<typeof AdversarialVerdictSchema>
export type ReviewFindingSeverity = z.infer<typeof ReviewFindingSeveritySchema>
export type AdversarialReviewer = z.infer<typeof AdversarialReviewerSchema>
export type ReviewFinding = z.infer<typeof ReviewFindingSchema>
export type ProjectAgendaAdversarial = z.infer<typeof ProjectAgendaAdversarialSchema>
export type AgendaItemSubWorktree = z.infer<typeof AgendaItemSubWorktreeSchema>
