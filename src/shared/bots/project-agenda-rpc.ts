import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  AdversarialLensSchema,
  AdversarialVerdictSchema,
  AgendaArtifactRefSchema,
  AgendaBudgetSchema,
  ReviewFindingSeveritySchema,
  VerificationGateSchema
} from './project-agenda'

const StructuredAdversarialReviewerInputSchema = lazyZodSchema(() =>
  z.object({
    reviewerId: z.string().min(1).max(64).optional(),
    member: z.string().min(1).max(160),
    lens: AdversarialLensSchema
  })
)

export const StructuredAgendaAdversarialConfigSchema = lazyZodSchema(() =>
  z.object({
    enabled: z.boolean(),
    reviewers: z.array(StructuredAdversarialReviewerInputSchema).max(3).default([])
  })
)

const StructuredProposalItemSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64).optional(),
    owner: z.string().min(1).max(160),
    task: z.string().min(1).max(1200),
    accept: z.string().min(1).max(1200),
    after: z.array(z.number().int().positive()).max(64).optional(),
    gates: z.array(VerificationGateSchema).max(16).optional()
  })
)

export const StructuredAgendaProposalPayloadSchema = lazyZodSchema(() =>
  z.object({
    title: z.string().min(1).max(160),
    summary: z.string().max(2000).optional(),
    items: z.array(StructuredProposalItemSchema).min(1).max(64),
    budget: AgendaBudgetSchema.optional(),
    adversarial: StructuredAgendaAdversarialConfigSchema.optional()
  })
)

export const StructuredAgendaReportPayloadSchema = lazyZodSchema(() =>
  z.object({
    planId: z.string().min(1).max(160).optional(),
    item: z.union([z.number().int().positive(), z.string().min(1).max(64)]),
    status: z.enum(['ok', 'blocked', 'failed']),
    summary: z.string().min(1).max(4000),
    artifacts: z.array(AgendaArtifactRefSchema).max(32).optional()
  })
)

const StructuredAmendmentItemUpdateInputSchema = lazyZodSchema(() =>
  z.object({
    itemNumber: z.number().int().positive(),
    owner: z.string().min(1).max(160).optional(),
    task: z.string().min(1).max(1200).optional(),
    accept: z.string().min(1).max(1200).optional(),
    after: z.array(z.number().int().positive()).max(64).optional(),
    gates: z.array(VerificationGateSchema).max(16).optional()
  })
)

export const StructuredAgendaAmendmentPayloadSchema = lazyZodSchema(() =>
  z.object({
    planId: z.string().min(1).max(160),
    reason: z.string().min(1).max(1200),
    addItems: z.array(StructuredProposalItemSchema).max(32).optional(),
    updateItems: z.array(StructuredAmendmentItemUpdateInputSchema).max(32).optional(),
    budgetOverride: AgendaBudgetSchema.partial().optional()
  })
)

const StructuredReviewRepairSchema = lazyZodSchema(() =>
  z.object({
    itemNumber: z.number().int().positive(),
    category: z.enum(['requirement', 'blocking-defect']),
    evidence: z.string().min(1).max(1200),
    filePath: z.string().min(1).max(400).optional(),
    line: z.number().int().positive().optional(),
    logPath: z.string().min(1).max(500).optional()
  })
)

export const StructuredAgendaReviewPayloadSchema = lazyZodSchema(() =>
  z.object({
    planId: z.string().min(1).max(160),
    verdict: z.enum(['deliver', 'repair', 'decision']),
    summary: z.string().min(1).max(4000),
    repairs: z.array(StructuredReviewRepairSchema).max(64).optional(),
    optionalPolish: z.array(z.string().min(1).max(400)).max(32).optional()
  })
)

export const StructuredReviewFindingInputSchema = lazyZodSchema(() =>
  z
    .object({
      id: z.string().min(1).max(64).optional(),
      severity: ReviewFindingSeveritySchema,
      itemNumber: z.number().int().positive().optional(),
      filePath: z.string().min(1).max(400).optional(),
      lineStart: z.number().int().positive().optional(),
      lineEnd: z.number().int().positive().optional(),
      evidence: z.string().trim().min(10).max(1600),
      requiredFix: z.string().trim().min(1).max(1200).optional()
    })
    .refine(
      (value) =>
        value.lineStart === undefined ||
        value.lineEnd === undefined ||
        value.lineEnd >= value.lineStart,
      'lineEnd must be greater than or equal to lineStart.'
    )
)

export const StructuredAgendaCritiquePayloadSchema = lazyZodSchema(() =>
  z.object({
    planId: z.string().min(1).max(160),
    reviewerId: z.string().min(1).max(64).optional(),
    verdict: AdversarialVerdictSchema,
    summary: z.string().trim().max(4000).optional(),
    findings: z.array(StructuredReviewFindingInputSchema).max(64).default([])
  })
)

const AgendaGateOverrideInputSchema = lazyZodSchema(() =>
  z.object({
    itemNumber: z.number().int().positive(),
    disabledGateIds: z.array(z.string().min(1).max(64)).max(16).optional(),
    removeGateIds: z.array(z.string().min(1).max(64)).max(16).optional(),
    gates: z.array(VerificationGateSchema).max(16).optional()
  })
)

const SessionAuthSchema = lazyZodSchema(() =>
  z.object({
    sessionId: z.string().min(1),
    sessionProof: z.string().min(1)
  })
)

export const BotGroupAgendaProposeParams = lazyZodSchema(() =>
  SessionAuthSchema.extend(StructuredAgendaProposalPayloadSchema.shape)
)

export const BotGroupAgendaReportParams = lazyZodSchema(() =>
  SessionAuthSchema.extend(StructuredAgendaReportPayloadSchema.shape)
)

export const BotGroupAgendaAmendParams = lazyZodSchema(() =>
  SessionAuthSchema.extend(StructuredAgendaAmendmentPayloadSchema.shape)
)

export const BotGroupAgendaReviewParams = lazyZodSchema(() =>
  SessionAuthSchema.extend(StructuredAgendaReviewPayloadSchema.shape)
)

export const AgendaCritiqueParamsSchema = lazyZodSchema(() =>
  SessionAuthSchema.extend(StructuredAgendaCritiquePayloadSchema.shape)
)

export const BotGroupAgendaCritiqueParams = AgendaCritiqueParamsSchema

export const BotGroupAgendaApproveParams = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    revision: z.number().int().positive(),
    messageId: z.string().uuid(),
    planId: z.string().min(1),
    text: z.string().trim().min(1).max(100_000),
    budget: AgendaBudgetSchema.partial().optional(),
    gateOverrides: z.array(AgendaGateOverrideInputSchema).max(64).optional(),
    adversarial: StructuredAgendaAdversarialConfigSchema.optional()
  })
)

export const BotGroupAgendaReadGateLogParams = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    planId: z.string().min(1),
    logArtifactPath: z.string().min(1).max(500)
  })
)

export const BotGroupAgendaApproveAmendmentParams = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    planId: z.string().min(1),
    amendmentId: z.string().min(1).optional()
  })
)

export const BotGroupAgendaRejectAmendmentParams = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1),
    threadId: z.string().min(1).optional(),
    planId: z.string().min(1),
    amendmentId: z.string().min(1).optional(),
    reason: z.string().max(1200).optional()
  })
)

export type StructuredAgendaAdversarialConfig = z.infer<
  typeof StructuredAgendaAdversarialConfigSchema
>
export type StructuredAgendaProposalPayload = z.infer<typeof StructuredAgendaProposalPayloadSchema>
export type StructuredAgendaReportPayload = z.infer<typeof StructuredAgendaReportPayloadSchema>
export type StructuredAgendaAmendmentPayload = z.infer<
  typeof StructuredAgendaAmendmentPayloadSchema
>
export type StructuredAgendaReviewPayload = z.infer<typeof StructuredAgendaReviewPayloadSchema>
export type StructuredReviewRepair = z.infer<typeof StructuredReviewRepairSchema>
export type StructuredReviewFindingInput = z.infer<typeof StructuredReviewFindingInputSchema>
export type StructuredAgendaCritiquePayload = z.infer<typeof StructuredAgendaCritiquePayloadSchema>
