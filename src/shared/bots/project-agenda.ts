import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  AgendaItemSubWorktreeSchema,
  ProjectAgendaAdversarialSchema
} from './project-agenda-adversarial-schema'

export {
  ADVERSARIAL_LENSES,
  AdversarialLensSchema,
  AdversarialReviewerSchema,
  AdversarialVerdictSchema,
  AgendaItemSubWorktreeSchema,
  ProjectAgendaAdversarialSchema,
  ReviewFindingSchema,
  ReviewFindingSeveritySchema,
  type AdversarialLens,
  type AdversarialReviewer,
  type AdversarialVerdict,
  type AgendaItemSubWorktree,
  type ProjectAgendaAdversarial,
  type ReviewFinding,
  type ReviewFindingSeverity
} from './project-agenda-adversarial-schema'

export const ProjectAgendaParticipantSchema = lazyZodSchema(() =>
  z.object({ id: z.string(), name: z.string(), session: z.string() })
)

export const VerificationGateSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64),
    kind: z.enum(['command', 'file-exists', 'schema-check', 'visual-check']),
    label: z.string().min(1).max(120),
    command: z.string().min(1).max(1000).optional(),
    targetPath: z.string().min(1).max(400).optional(),
    schemaPath: z.string().min(1).max(400).optional(),
    timeoutMs: z.number().int().min(1_000).max(900_000).default(120_000),
    required: z.boolean().default(true),
    workingDir: z.enum(['task-workspace', 'sub-worktree']).optional(),
    disabled: z.boolean().optional()
  })
)

export const GateExecutionReceiptSchema = lazyZodSchema(() =>
  z.object({
    gateId: z.string().min(1).max(64),
    attempt: z.number().int().positive(),
    status: z.enum(['passed', 'failed', 'timed-out', 'skipped']),
    exitCode: z.number().int().optional(),
    durationMs: z.number().int().nonnegative(),
    summary: z.string().max(1200),
    logArtifactPath: z.string().max(500).optional(),
    outputArtifacts: z.array(z.string().max(500)).max(32).optional(),
    finishedAt: z.number().int()
  })
)

export const AgendaBudgetSchema = lazyZodSchema(() =>
  z.object({
    maxAutoRepairRounds: z.number().int().min(0).max(5).default(1),
    maxItemGateRetries: z.number().int().min(0).max(5).default(2),
    maxTotalTurns: z.number().int().min(1).max(256).optional(),
    maxDurationMs: z.number().int().min(30_000).max(86_400_000).optional(),
    maxItemTimeoutMs: z.number().int().min(10_000).max(3_600_000).optional()
  })
)

export const AgendaArtifactRefSchema = lazyZodSchema(() =>
  z.object({
    kind: z.enum(['commit', 'file', 'screenshot', 'log', 'url']),
    ref: z.string().min(1).max(500),
    label: z.string().min(1).max(160).optional()
  })
)

export const AgendaAmendmentNewItemSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64).optional(),
    owner: ProjectAgendaParticipantSchema,
    task: z.string().min(1).max(1200),
    accept: z.string().min(1).max(1200),
    after: z.array(z.number().int().positive()).optional(),
    gates: z.array(VerificationGateSchema).max(16).optional()
  })
)

export const AgendaAmendmentItemUpdateSchema = lazyZodSchema(() =>
  z.object({
    itemNumber: z.number().int().positive(),
    owner: ProjectAgendaParticipantSchema.optional(),
    task: z.string().min(1).max(1200).optional(),
    accept: z.string().min(1).max(1200).optional(),
    after: z.array(z.number().int().positive()).optional(),
    gates: z.array(VerificationGateSchema).max(16).optional()
  })
)

export const AgendaAmendmentSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(64),
    proposedBy: ProjectAgendaParticipantSchema,
    proposedAt: z.number().int(),
    reason: z.string().min(1).max(1200),
    requiresApproval: z.boolean(),
    status: z.enum(['pending', 'approved', 'rejected']).default('pending'),
    addItems: z.array(AgendaAmendmentNewItemSchema).max(32).default([]),
    updateItems: z.array(AgendaAmendmentItemUpdateSchema).max(32).default([]),
    budgetOverride: AgendaBudgetSchema.partial().optional()
  })
)

export const AgendaDecisionReasonSchema = lazyZodSchema(() =>
  z.enum(['member', 'dependency', 'review', 'limit', 'gate-failed', 'budget-exceeded', 'amendment'])
)

export const AgendaItemGateStateSchema = lazyZodSchema(() =>
  z.enum(['idle', 'running', 'passed', 'failed'])
)

export const ProjectAgendaSchema = lazyZodSchema(() =>
  z.object({
    protocolVersion: z.union([z.literal(1), z.literal(2)]).optional(),
    title: z.string(),
    summary: z.string().optional(),
    lead: ProjectAgendaParticipantSchema,
    phase: z.enum(['draft', 'working', 'adversarial-review', 'review', 'delivered', 'decision']),
    round: z.number().int().nonnegative(),
    firstReview: z.string().optional(),
    decisionReason: AgendaDecisionReasonSchema.optional(),
    reviewReply: z.string().optional(),
    reviewId: z.string().optional(),
    budget: AgendaBudgetSchema.optional(),
    turnsUsed: z.number().int().nonnegative().optional(),
    startedAt: z.number().int().optional(),
    pendingAmendment: AgendaAmendmentSchema.optional(),
    adversarial: ProjectAgendaAdversarialSchema.optional(),
    items: z
      .array(
        z.object({
          id: z.string().optional(),
          owner: ProjectAgendaParticipantSchema,
          task: z.string(),
          accept: z.string(),
          after: z.array(z.number().int().positive()).optional(),
          evidence: z.string().optional(),
          priorReceipt: z.string().optional(),
          dispatch: z.string().optional(),
          receipt: z.string().optional(),
          reported: z.boolean().optional(),
          failed: z.boolean().optional(),
          blocker: z.string().optional(),
          gates: z.array(VerificationGateSchema).max(16).optional(),
          gateState: AgendaItemGateStateSchema.optional(),
          gateReceipts: z.array(GateExecutionReceiptSchema).optional(),
          gateRetries: z.number().int().nonnegative().optional(),
          artifactRefs: z.array(AgendaArtifactRefSchema).max(32).optional(),
          structuredSummary: z.string().max(4000).optional(),
          subWorktree: AgendaItemSubWorktreeSchema.optional()
        })
      )
      .transform((items) => items.map((item, i) => ({ ...item, id: item.id ?? `item-${i + 1}` })))
  })
)

export type ProjectAgendaParticipant = z.infer<typeof ProjectAgendaParticipantSchema>
export type VerificationGate = z.infer<typeof VerificationGateSchema>
export type GateExecutionReceipt = z.infer<typeof GateExecutionReceiptSchema>
export type AgendaBudget = z.infer<typeof AgendaBudgetSchema>
export type AgendaArtifactRef = z.infer<typeof AgendaArtifactRefSchema>
export type AgendaAmendmentNewItem = z.infer<typeof AgendaAmendmentNewItemSchema>
export type AgendaAmendmentItemUpdate = z.infer<typeof AgendaAmendmentItemUpdateSchema>
export type AgendaAmendment = z.infer<typeof AgendaAmendmentSchema>
export type AgendaDecisionReason = z.infer<typeof AgendaDecisionReasonSchema>
export type AgendaItemGateState = z.infer<typeof AgendaItemGateStateSchema>
export type ProjectAgenda = z.infer<typeof ProjectAgendaSchema>
export type ProjectAgendaItem = ProjectAgenda['items'][number]
export type RoomAgenda = { id: string; operationId?: string; agenda: ProjectAgenda }

export const DEFAULT_AGENDA_BUDGET = {
  maxAutoRepairRounds: 1,
  maxItemGateRetries: 2
} as const

export function effectiveAgendaBudget(plan: Pick<ProjectAgenda, 'budget'>): AgendaBudget {
  return {
    maxAutoRepairRounds:
      plan.budget?.maxAutoRepairRounds ?? DEFAULT_AGENDA_BUDGET.maxAutoRepairRounds,
    maxItemGateRetries: plan.budget?.maxItemGateRetries ?? DEFAULT_AGENDA_BUDGET.maxItemGateRetries,
    ...(plan.budget?.maxTotalTurns !== undefined
      ? { maxTotalTurns: plan.budget.maxTotalTurns }
      : {}),
    ...(plan.budget?.maxDurationMs !== undefined
      ? { maxDurationMs: plan.budget.maxDurationMs }
      : {}),
    ...(plan.budget?.maxItemTimeoutMs !== undefined
      ? { maxItemTimeoutMs: plan.budget.maxItemTimeoutMs }
      : {})
  }
}

export function activeItemGates(item: Pick<ProjectAgendaItem, 'gates'>): VerificationGate[] {
  return (item.gates ?? []).filter((gate) => !gate.disabled)
}

export function agendaBudgetExceededReason(
  plan: Pick<ProjectAgenda, 'budget' | 'turnsUsed' | 'startedAt'>,
  now = Date.now()
): 'turns' | 'duration' | null {
  const budget = plan.budget
  if (!budget) {
    return null
  }
  if (budget.maxTotalTurns !== undefined && (plan.turnsUsed ?? 0) >= budget.maxTotalTurns) {
    return 'turns'
  }
  if (
    budget.maxDurationMs !== undefined &&
    plan.startedAt !== undefined &&
    now - plan.startedAt >= budget.maxDurationMs
  ) {
    return 'duration'
  }
  return null
}

export function agendaProgress(plan: ProjectAgenda) {
  const reported = plan.items.filter((item) => item.reported).length
  const assigned = plan.items.filter((item) => item.dispatch && !item.reported)
  return { reported, assigned, total: plan.items.length }
}

export function currentRoomAgenda(entries: readonly RoomAgenda[] | undefined) {
  return entries?.find((entry) => entry.agenda.phase !== 'delivered') ?? entries?.[0]
}
