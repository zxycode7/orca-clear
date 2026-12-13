import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/bot-group'
import {
  effectiveAgendaBudget,
  type AgendaAmendment,
  type AgendaAmendmentItemUpdate,
  type AgendaAmendmentNewItem,
  type AgendaBudget,
  type ProjectAgenda
} from '../../shared/bots/project-agenda'
import {
  resolveEligibleAgendaMember,
  validateAgendaAmendmentGraph,
  validateVerificationGates
} from '../../shared/bots/project-agenda-graph-validation'
import { StructuredAgendaAmendmentPayloadSchema } from '../../shared/bots/project-agenda-rpc'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'

function formatIssue(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
}): string {
  const issue = error.issues[0]
  if (!issue) {
    return 'Invalid agenda amendment payload.'
  }
  const path = issue.path.map(String).join('.')
  return path ? `${path}: ${issue.message}` : issue.message
}

function budgetRaisesLimit(
  current: AgendaBudget,
  override: Partial<AgendaBudget> | undefined
): boolean {
  if (!override) {
    return false
  }
  return (
    (override.maxAutoRepairRounds !== undefined &&
      override.maxAutoRepairRounds > current.maxAutoRepairRounds) ||
    (override.maxItemGateRetries !== undefined &&
      override.maxItemGateRetries > current.maxItemGateRetries) ||
    (override.maxTotalTurns !== undefined &&
      (current.maxTotalTurns === undefined || override.maxTotalTurns > current.maxTotalTurns)) ||
    (override.maxDurationMs !== undefined &&
      (current.maxDurationMs === undefined || override.maxDurationMs > current.maxDurationMs)) ||
    (override.maxItemTimeoutMs !== undefined &&
      (current.maxItemTimeoutMs === undefined ||
        override.maxItemTimeoutMs > current.maxItemTimeoutMs))
  )
}

export function validateStructuredAmendment(
  rawPayload: unknown,
  plan: ProjectAgenda,
  room: BotGroup,
  bots: readonly Bot[],
  caller: { botId: string; memberSessionId: string },
  options: { now?: number; amendmentId?: string } = {}
): AgendaAmendment {
  const parsed = StructuredAgendaAmendmentPayloadSchema.safeParse(rawPayload)
  if (!parsed.success) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', formatIssue(parsed.error))
  }
  if (plan.phase !== 'working' && plan.phase !== 'decision') {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda in phase "${plan.phase}" cannot be amended.`
    )
  }
  if (plan.pendingAmendment?.status === 'pending') {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'An agenda amendment is already awaiting confirmation.',
      { remediation: 'Approve or reject the pending amendment before submitting another.' }
    )
  }
  const proposer = resolveEligibleAgendaMember(caller.botId, room, bots)
  if (proposer.participant.session !== caller.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Caller session does not match an active member of this project room.'
    )
  }
  const rawAdd = parsed.data.addItems ?? []
  const rawUpdate = parsed.data.updateItems ?? []
  if (rawAdd.length === 0 && rawUpdate.length === 0 && !parsed.data.budgetOverride) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Agenda amendment must add items, update items, or override budget.'
    )
  }

  let requiresApproval = false
  const addItems: AgendaAmendmentNewItem[] = rawAdd.map((entry, offset) => {
    const targetNumber = plan.items.length + offset + 1
    const resolved = resolveEligibleAgendaMember(entry.owner, room, bots)
    validateVerificationGates(entry.gates, `amended item #${targetNumber}`)
    if (resolved.member.profile?.readOnly !== true || (entry.gates?.length ?? 0) > 0) {
      requiresApproval = true
    }
    return {
      ...(entry.id?.trim() ? { id: entry.id.trim() } : {}),
      owner: resolved.participant,
      task: entry.task.trim(),
      accept: entry.accept.trim(),
      ...(entry.after?.length ? { after: [...entry.after] } : {}),
      ...(entry.gates?.length ? { gates: entry.gates } : {})
    }
  })

  const updateItems: AgendaAmendmentItemUpdate[] = rawUpdate.map((entry) => {
    const resolvedOwner = entry.owner
      ? resolveEligibleAgendaMember(entry.owner, room, bots)
      : undefined
    if (entry.gates !== undefined) {
      validateVerificationGates(entry.gates, `amended item #${entry.itemNumber}`)
      requiresApproval = true
    }
    if (resolvedOwner && resolvedOwner.member.profile?.readOnly !== true) {
      requiresApproval = true
    }
    return {
      itemNumber: entry.itemNumber,
      ...(resolvedOwner ? { owner: resolvedOwner.participant } : {}),
      ...(entry.task !== undefined ? { task: entry.task.trim() } : {}),
      ...(entry.accept !== undefined ? { accept: entry.accept.trim() } : {}),
      ...(entry.after !== undefined ? { after: [...entry.after] } : {}),
      ...(entry.gates !== undefined ? { gates: entry.gates } : {})
    }
  })

  validateAgendaAmendmentGraph(plan.items, addItems, updateItems)

  const currentBudget = effectiveAgendaBudget(plan)
  if (budgetRaisesLimit(currentBudget, parsed.data.budgetOverride)) {
    requiresApproval = true
  }
  if (currentBudget.maxTotalTurns !== undefined) {
    const remainingUnreported = plan.items.filter((item) => !item.reported).length
    if (
      (plan.turnsUsed ?? 0) + remainingUnreported + addItems.length >
      currentBudget.maxTotalTurns
    ) {
      requiresApproval = true
    }
  }

  return {
    id: options.amendmentId ?? `amend-${randomUUID().slice(0, 8)}`,
    proposedBy: proposer.participant,
    proposedAt: options.now ?? Date.now(),
    reason: parsed.data.reason.trim(),
    requiresApproval,
    status: 'pending',
    addItems,
    updateItems,
    ...(parsed.data.budgetOverride ? { budgetOverride: parsed.data.budgetOverride } : {})
  }
}
