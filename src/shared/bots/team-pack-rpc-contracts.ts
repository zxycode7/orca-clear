import * as z from 'zod'
import { BOT_AGENTS } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { AgentCapabilityTagSchema } from './local-agent-probe'
import {
  TeamPackEvalCaseSchema,
  TeamPackGatePresetSchema,
  TeamPackSlugSchema,
  type GateApprovalFingerprint,
  type TeamPackGatePreset,
  type TeamPackManifest,
  type TeamPackRole
} from './team-pack-schema'
import type { TeamPresetSlotBindingPlan } from './team-preset-slot-binding'

const APPROVAL_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/

export const TeamPackSlotOverrideSchema = lazyZodSchema(() =>
  z
    .object({
      agent: z.enum(BOT_AGENTS),
      model: z.string().min(1).max(160).optional(),
      effort: z.string().min(1).max(64).optional()
    })
    .strict()
)

export const TeamEvalMatrixVariantSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema,
      label: z.string().min(1).max(120),
      roleBindings: z.record(TeamPackSlugSchema, z.enum(BOT_AGENTS))
    })
    .strict()
)

export const TeamEvalMatrixSchema = lazyZodSchema(() =>
  z
    .object({
      variants: z.array(TeamEvalMatrixVariantSchema).min(1).max(12)
    })
    .strict()
)

export const TeamPackInspectParamsSchema = lazyZodSchema(() =>
  z
    .object({
      sourcePath: z.string().min(1).max(1024),
      repoId: z.string().min(1).max(256),
      hostId: z.string().min(1).max(128).optional(),
      overrides: z.record(TeamPackSlugSchema, TeamPackSlotOverrideSchema).optional()
    })
    .strict()
)

export const TeamPackApplyParamsSchema = lazyZodSchema(() =>
  z
    .object({
      sourcePath: z.string().min(1).max(1024),
      repoId: z.string().min(1).max(256),
      hostId: z.string().min(1).max(128).optional(),
      overrides: z.record(TeamPackSlugSchema, TeamPackSlotOverrideSchema).optional(),
      approvedGateCommandHashes: z.record(
        TeamPackSlugSchema,
        z.string().regex(APPROVAL_HASH_PATTERN)
      ),
      destinationPackDir: z.string().min(1).max(1024).optional()
    })
    .strict()
)

export const TeamPackExportRoleInputSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema,
      name: z.string().min(1).max(120).optional(),
      soulMarkdown: z.string().min(1).max(64_000),
      readOnly: z.boolean().default(false),
      preferredCapabilities: z.array(AgentCapabilityTagSchema).max(8).optional(),
      preferDifferentProviderFrom: TeamPackSlugSchema.optional(),
      adversarialLens: TeamPackSlugSchema.optional(),
      allowedTools: z.array(z.string().min(1).max(64)).max(32).optional(),
      description: z.string().max(400).optional()
    })
    .strict()
)

export const TeamPackExportParamsSchema = lazyZodSchema(() =>
  z
    .object({
      outputPath: z.string().min(1).max(1024),
      format: z.enum(['directory', 'archive']).default('directory'),
      id: TeamPackSlugSchema,
      name: z.string().min(1).max(120),
      version: z.string().min(1).max(64).default('1.0.0'),
      license: z.string().min(1).max(64).default('MIT'),
      description: z.string().max(600).optional(),
      leadRole: TeamPackSlugSchema,
      defaultAgent: z.enum(BOT_AGENTS).optional(),
      roles: z.array(TeamPackExportRoleInputSchema).min(1).max(16),
      gates: z.array(TeamPackGatePresetSchema).max(32).optional(),
      evals: z.array(TeamPackEvalCaseSchema).max(32).optional()
    })
    .strict()
)

export const TeamPackRunEvalParamsSchema = lazyZodSchema(() =>
  z
    .object({
      packPath: z.string().min(1).max(1024),
      projectDir: z.string().min(1).max(1024),
      repoId: z.string().min(1).max(256).optional(),
      hostId: z.string().min(1).max(128).optional(),
      caseIds: z.array(TeamPackSlugSchema).min(1).max(32).optional(),
      maxCases: z.number().int().min(1).max(32).optional(),
      maxRuns: z.number().int().min(1).max(64).optional(),
      matrix: TeamEvalMatrixSchema.optional(),
      approvedGateCommandHashes: z
        .record(z.string().min(1), z.string().regex(APPROVAL_HASH_PATTERN))
        .optional()
    })
    .strict()
)

export type TeamEvalMatrixVariant = z.infer<typeof TeamEvalMatrixVariantSchema>
export type TeamEvalMatrix = z.infer<typeof TeamEvalMatrixSchema>
export type TeamPackInspectParams = z.infer<typeof TeamPackInspectParamsSchema>
export type TeamPackApplyParams = z.infer<typeof TeamPackApplyParamsSchema>
export type TeamPackExportParams = z.infer<typeof TeamPackExportParamsSchema>
export type TeamPackRunEvalParams = z.infer<typeof TeamPackRunEvalParamsSchema>

export type TeamPackGateApprovalStatus = 'approved' | 'unapproved' | 'stale' | 'no-command'

export type TeamPackGateReviewItem = {
  gateId: string
  kind: TeamPackGatePreset['kind']
  label: string
  command?: string
  required: boolean
  commandHash?: string
  previousApprovedHash?: string
  approvalStatus: TeamPackGateApprovalStatus
}

export type TeamPackRoleReviewItem = {
  role: TeamPackRole
  soulMarkdown: string
}

export type TeamPackInspectionReport = {
  packId: string
  version: string
  hostId: string
  repoId: string
  manifest: TeamPackManifest
  roles: readonly TeamPackRoleReviewItem[]
  bindingPlan: TeamPresetSlotBindingPlan
  gateReviews: readonly TeamPackGateReviewItem[]
  requiresGateApproval: boolean
  unapprovedGateIds: readonly string[]
  staleGateIds: readonly string[]
  evalCount: number
  warnings: readonly string[]
}

export type TeamPackApplyResult = {
  ok: true
  repoId: string
  hostId: string
  packId: string
  version: string
  manifest: TeamPackManifest
  bindingPlan: TeamPresetSlotBindingPlan
  approvedGates: readonly GateApprovalFingerprint[]
  destinationPackDir?: string
}

export type TeamEvalGateOutcome = {
  gateId: string
  kind: TeamPackGatePreset['kind']
  label: string
  required: boolean
  status: 'passed' | 'failed' | 'timed-out' | 'skipped'
  durationMs: number
  summary: string
}

export type TeamEvalCaseResult = {
  caseId: string
  title: string
  variantId: string
  passed: boolean
  firstPass: boolean
  gateFailures: number
  autoRepairs: number
  adversarialBlockers: number
  totalTurns: number
  durationMs: number
  gates: readonly TeamEvalGateOutcome[]
}

export type TeamEvalMetrics = {
  totalCases: number
  passedCases: number
  firstPassRate: number
  gateFailures: number
  autoRepairs: number
  adversarialBlockers: number
  totalTurns: number
  durationMs: number
}

export type TeamEvalVariantReport = {
  variantId: string
  label: string
  roleBindings: Readonly<Record<string, string>>
  metrics: TeamEvalMetrics
  cases: readonly TeamEvalCaseResult[]
}

export type TeamEvalReport = {
  packId: string
  packVersion: string
  generatedAt: number
  variants: readonly TeamEvalVariantReport[]
  summary: TeamEvalMetrics
}
