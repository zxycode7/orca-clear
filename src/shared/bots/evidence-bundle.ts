import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const EVIDENCE_RISK_REASONS = [
  'schema-change',
  'auth-or-security',
  'public-api',
  'large-rewrite',
  'deleted-file'
] as const

export const EvidenceRiskReasonSchema = lazyZodSchema(() => z.enum(EVIDENCE_RISK_REASONS))

export const EvidenceRiskFileSchema = lazyZodSchema(() =>
  z.object({
    path: z.string().min(1).max(1024),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
    reasons: z.array(EvidenceRiskReasonSchema).min(1).max(EVIDENCE_RISK_REASONS.length)
  })
)

export const EVIDENCE_GATE_STATUSES = ['passed', 'failed', 'timed-out', 'skipped'] as const

export const EvidenceGateStatusSchema = lazyZodSchema(() => z.enum(EVIDENCE_GATE_STATUSES))

export const EvidenceGateEntrySchema = lazyZodSchema(() =>
  z.object({
    itemNumber: z.number().int().positive(),
    gateId: z.string().min(1).max(64).optional(),
    gateLabel: z.string().min(1).max(200),
    required: z.boolean().optional(),
    status: EvidenceGateStatusSchema,
    exitCode: z.number().int().optional(),
    durationMs: z.number().int().nonnegative(),
    summary: z.string().max(1200).optional(),
    logArtifactPath: z.string().min(1).max(500).optional()
  })
)

export const EVIDENCE_ADVERSARIAL_VERDICTS = ['approve', 'request-changes', 'abstain'] as const

export const EvidenceAdversarialVerdictSchema = lazyZodSchema(() =>
  z.enum(EVIDENCE_ADVERSARIAL_VERDICTS)
)

export const EvidenceAdversarialEntrySchema = lazyZodSchema(() =>
  z.object({
    reviewerName: z.string().min(1).max(160),
    agent: z.string().min(1).max(120),
    model: z.string().min(1).max(160).optional(),
    lens: z.string().min(1).max(120),
    heterogeneous: z.boolean(),
    verdict: EvidenceAdversarialVerdictSchema,
    blockingCount: z.number().int().nonnegative(),
    warningCount: z.number().int().nonnegative()
  })
)

export const EvidenceVisualProofSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(120),
    label: z.string().min(1).max(200),
    viewport: z.string().min(1).max(64).optional(),
    beforePath: z.string().min(1).max(1024).optional(),
    afterPath: z.string().min(1).max(1024)
  })
)

export const EVIDENCE_VERDICTS = ['ready-to-accept', 'needs-attention', 'blocked'] as const

export const EvidenceVerdictSchema = lazyZodSchema(() => z.enum(EVIDENCE_VERDICTS))

export const EvidenceChangeStatsSchema = lazyZodSchema(() =>
  z.object({
    filesChanged: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative()
  })
)

export const EvidenceBundleSchema = lazyZodSchema(() =>
  z.object({
    bundleId: z.string().min(1).max(160),
    groupId: z.string().min(1).max(160),
    planId: z.string().min(1).max(160).optional(),
    sourceMessageId: z.string().min(1).max(160).optional(),
    generatedAt: z.number().int().nonnegative(),
    workspaceKind: z.enum(['git', 'folder']),
    commitSha: z.string().min(1).max(128).optional(),
    branch: z.string().min(1).max(256).optional(),
    verdict: EvidenceVerdictSchema,
    changeStats: EvidenceChangeStatsSchema,
    riskSpotlight: z.array(EvidenceRiskFileSchema).max(5),
    gateMatrix: z.array(EvidenceGateEntrySchema),
    adversarialSummary: z.array(EvidenceAdversarialEntrySchema).optional(),
    visualProofs: z.array(EvidenceVisualProofSchema)
  })
)

export const BotGroupEvidenceReadParamsSchema = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1).max(160),
    bundleId: z.string().min(1).max(160)
  })
)

export const BotGroupEvidenceAcceptParamsSchema = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1).max(160),
    bundleId: z.string().min(1).max(160),
    targetBranch: z.string().min(1).max(256).optional(),
    paths: z
      .array(
        z.object({
          path: z.string().min(1).max(32_768),
          revision: z.string().regex(/^[0-9a-f]{64}$/)
        })
      )
      .max(10_000)
      .optional()
  })
)

export const BotGroupEvidenceExportHtmlParamsSchema = lazyZodSchema(() =>
  z.object({
    groupId: z.string().min(1).max(160),
    bundleId: z.string().min(1).max(160),
    format: z.enum(['html', 'markdown']).optional(),
    outputPath: z.string().min(1).max(1024).optional()
  })
)

export type EvidenceRiskReason = z.infer<typeof EvidenceRiskReasonSchema>
export type EvidenceRiskFile = z.infer<typeof EvidenceRiskFileSchema>
export type EvidenceGateStatus = z.infer<typeof EvidenceGateStatusSchema>
export type EvidenceGateEntry = z.infer<typeof EvidenceGateEntrySchema>
export type EvidenceAdversarialVerdict = z.infer<typeof EvidenceAdversarialVerdictSchema>
export type EvidenceAdversarialEntry = z.infer<typeof EvidenceAdversarialEntrySchema>
export type EvidenceVisualProof = z.infer<typeof EvidenceVisualProofSchema>
export type EvidenceVerdict = z.infer<typeof EvidenceVerdictSchema>
export type EvidenceChangeStats = z.infer<typeof EvidenceChangeStatsSchema>
export type EvidenceBundle = z.infer<typeof EvidenceBundleSchema>
export type BotGroupEvidenceReadParams = z.infer<typeof BotGroupEvidenceReadParamsSchema>
export type BotGroupEvidenceAcceptParams = z.infer<typeof BotGroupEvidenceAcceptParamsSchema>
export type BotGroupEvidenceExportHtmlParams = z.infer<
  typeof BotGroupEvidenceExportHtmlParamsSchema
>

export type EvidenceVerdictGateInput = Pick<EvidenceGateEntry, 'status' | 'required'>
export type EvidenceVerdictAdversarialInput = Pick<
  EvidenceAdversarialEntry,
  'verdict' | 'blockingCount' | 'warningCount'
>

/**
 * Pure deterministic verdict derived strictly from gate receipts and adversarial review counts.
 * Guarantees no failed/timed-out required gate or blocking review finding ever resolves to green.
 */
export function computeEvidenceVerdict(
  gates: readonly EvidenceVerdictGateInput[],
  adversarial?: readonly EvidenceVerdictAdversarialInput[]
): EvidenceVerdict {
  const hasBlockedRequiredGate = gates.some(
    (gate) => gate.required !== false && (gate.status === 'failed' || gate.status === 'timed-out')
  )
  if (hasBlockedRequiredGate) {
    return 'blocked'
  }

  const hasBlockingReview = (adversarial ?? []).some(
    (entry) => entry.blockingCount > 0 || entry.verdict === 'request-changes'
  )
  if (hasBlockingReview) {
    return 'blocked'
  }

  const hasPassedGate = gates.some((gate) => gate.status === 'passed')
  if (!hasPassedGate) {
    return 'needs-attention'
  }

  const hasSkippedRequiredGate = gates.some(
    (gate) => gate.required !== false && gate.status === 'skipped'
  )
  const hasFailedOptionalGate = gates.some(
    (gate) => gate.required === false && (gate.status === 'failed' || gate.status === 'timed-out')
  )
  if (hasSkippedRequiredGate || hasFailedOptionalGate) {
    return 'needs-attention'
  }

  const hasReviewAttention = (adversarial ?? []).some(
    (entry) => entry.warningCount > 0 || entry.verdict === 'abstain'
  )
  if (hasReviewAttention) {
    return 'needs-attention'
  }

  return 'ready-to-accept'
}
