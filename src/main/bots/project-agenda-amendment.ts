import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import {
  activeItemGates,
  AgendaBudgetSchema,
  effectiveAgendaBudget,
  type AgendaAmendment,
  type ProjectAgenda
} from '../../shared/bots/project-agenda'
import {
  isAgendaParticipantAvailable,
  validateAgendaAmendmentGraph,
  validateVerificationGates
} from '../../shared/bots/project-agenda-graph-validation'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import type { BotGroupRuntime } from './bot-group-runtime'
import {
  assignAgendaItems,
  commitAgendaState,
  dispatchAgendaStep,
  hasInFlightAgendaItems,
  readyAgendaAssignments,
  remainingAgendaTurnAllowance,
  type AgendaDispatch
} from './project-agenda-dispatch'
import { validateStructuredAmendment } from './project-agenda-protocol'

function requireMutablePlan(
  groups: BotGroupRuntime,
  room: BotGroup,
  threadId: string | undefined,
  planId: string
): { source: BotGroupMessage; plan: ProjectAgenda } {
  const source = groups.store.message(planId)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== threadId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda "${planId}" was not found in this room.`
    )
  }
  return { source, plan: source.agenda }
}

function applyAmendmentToPlan(plan: ProjectAgenda, amendment: AgendaAmendment): void {
  const updatesByNumber = new Map(amendment.updateItems.map((entry) => [entry.itemNumber, entry]))
  for (let index = 0; index < plan.items.length; index++) {
    const update = updatesByNumber.get(index + 1)
    if (!update) {
      continue
    }
    const item = plan.items[index]
    if (update.owner) {
      item.owner = update.owner
    }
    if (update.task !== undefined) {
      item.task = update.task
    }
    if (update.accept !== undefined) {
      item.accept = update.accept
    }
    if (update.after !== undefined) {
      item.after = update.after.length > 0 ? [...update.after] : undefined
    }
    if (update.gates !== undefined) {
      item.gates = update.gates.length > 0 ? update.gates : undefined
      item.gateState = activeItemGates(item).length > 0 ? 'idle' : undefined
      item.gateRetries = 0
    }
  }

  for (const addition of amendment.addItems) {
    const nextNumber = plan.items.length + 1
    const hasGates = (addition.gates ?? []).some((gate) => !gate.disabled)
    plan.items.push({
      id: addition.id ?? `item-${nextNumber}`,
      owner: addition.owner,
      task: addition.task,
      accept: addition.accept,
      ...(addition.after?.length ? { after: [...addition.after] } : {}),
      ...(addition.gates?.length ? { gates: addition.gates } : {}),
      ...(hasGates ? { gateState: 'idle' as const, gateRetries: 0 } : {})
    })
  }

  if (amendment.budgetOverride) {
    plan.budget = AgendaBudgetSchema.parse({
      ...effectiveAgendaBudget(plan),
      ...amendment.budgetOverride
    })
  }
  plan.pendingAmendment = undefined
}

async function resumePostAmendmentScheduling(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  now: number
): Promise<AgendaDispatch[]> {
  if (plan.items.every((item) => item.reported)) {
    if (plan.items.some((item) => item.failed && item.gateState === 'failed')) {
      plan.phase = 'decision'
      plan.decisionReason = 'gate-failed'
      return []
    }
    if (remainingAgendaTurnAllowance(plan, now).exceeded) {
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
      return []
    }
    if (!isAgendaParticipantAvailable(room, bots, plan.lead, source.sequence)) {
      plan.phase = 'decision'
      plan.decisionReason = 'member'
      return []
    }
    const review = await dispatchAgendaStep(groups, room, bots, source, plan)
    plan.reviewReply = undefined
    plan.reviewId = review.post.id
    plan.phase = 'review'
    plan.decisionReason = undefined
    return [review]
  }

  const ready = readyAgendaAssignments(plan)
  if (ready.length > 0) {
    return assignAgendaItems(groups, room, bots, source, plan, ready, now)
  }
  if (hasInFlightAgendaItems(plan)) {
    plan.phase = 'working'
    plan.decisionReason = undefined
    return []
  }
  plan.phase = 'decision'
  plan.decisionReason = plan.items.some((item) => item.failed && item.gateState === 'failed')
    ? 'gate-failed'
    : 'dependency'
  return []
}

export async function proposeAgendaAmendment(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  threadId: string | undefined,
  planId: string,
  caller: { botId: string; memberSessionId: string },
  rawPayload: unknown,
  options: { now?: number; amendmentId?: string } = {}
): Promise<{
  amendment: AgendaAmendment
  applied: boolean
  agenda: ProjectAgenda
  posted: BotGroupMessage[]
}> {
  const now = options.now ?? Date.now()
  const { source, plan } = requireMutablePlan(groups, room, threadId, planId)
  const amendment = validateStructuredAmendment(rawPayload, plan, room, bots, caller, options)

  if (!amendment.requiresApproval) {
    applyAmendmentToPlan(plan, amendment)
    const pending = await resumePostAmendmentScheduling(groups, room, bots, source, plan, now)
    const posted = commitAgendaState(groups, source, plan, pending)
    return {
      amendment: { ...amendment, status: 'approved' },
      applied: true,
      agenda: plan,
      posted
    }
  }

  plan.pendingAmendment = amendment
  if (!hasInFlightAgendaItems(plan)) {
    plan.phase = 'decision'
    plan.decisionReason = 'amendment'
  }
  const posted = commitAgendaState(groups, source, plan, [])
  return { amendment, applied: false, agenda: plan, posted }
}

export async function approveAgendaAmendment(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  threadId: string | undefined,
  planId: string,
  amendmentId?: string,
  options: { now?: number } = {}
): Promise<{ agenda: ProjectAgenda; posted: BotGroupMessage[] }> {
  const now = options.now ?? Date.now()
  const { source, plan } = requireMutablePlan(groups, room, threadId, planId)
  const pendingAmendment = plan.pendingAmendment
  if (!pendingAmendment || pendingAmendment.status !== 'pending') {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'This agenda has no pending amendment awaiting approval.'
    )
  }
  if (amendmentId && pendingAmendment.id !== amendmentId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Pending amendment "${pendingAmendment.id}" does not match requested "${amendmentId}".`
    )
  }

  for (let offset = 0; offset < pendingAmendment.addItems.length; offset++) {
    const addition = pendingAmendment.addItems[offset]
    validateVerificationGates(addition.gates, `amended item #${plan.items.length + offset + 1}`)
    if (!isAgendaParticipantAvailable(room, bots, addition.owner, source.sequence)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Participant "${addition.owner.name}" is no longer available for this amendment.`
      )
    }
  }
  for (const update of pendingAmendment.updateItems) {
    if (update.gates) {
      validateVerificationGates(update.gates, `amended item #${update.itemNumber}`)
    }
    if (update.owner && !isAgendaParticipantAvailable(room, bots, update.owner, source.sequence)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Participant "${update.owner.name}" is no longer available for this amendment.`
      )
    }
  }

  validateAgendaAmendmentGraph(plan.items, pendingAmendment.addItems, pendingAmendment.updateItems)
  applyAmendmentToPlan(plan, pendingAmendment)
  const pending = await resumePostAmendmentScheduling(groups, room, bots, source, plan, now)
  const posted = commitAgendaState(groups, source, plan, pending)
  return { agenda: plan, posted }
}

export async function rejectAgendaAmendment(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  threadId: string | undefined,
  planId: string,
  amendmentId?: string,
  options: { now?: number } = {}
): Promise<{ agenda: ProjectAgenda; posted: BotGroupMessage[] }> {
  const now = options.now ?? Date.now()
  const { source, plan } = requireMutablePlan(groups, room, threadId, planId)
  const pendingAmendment = plan.pendingAmendment
  if (!pendingAmendment || pendingAmendment.status !== 'pending') {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'This agenda has no pending amendment to reject.'
    )
  }
  if (amendmentId && pendingAmendment.id !== amendmentId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Pending amendment "${pendingAmendment.id}" does not match requested "${amendmentId}".`
    )
  }

  plan.pendingAmendment = undefined
  const shouldResume = plan.phase === 'decision' && plan.decisionReason === 'amendment'
  const pending = shouldResume
    ? await resumePostAmendmentScheduling(groups, room, bots, source, plan, now)
    : []
  const posted = commitAgendaState(groups, source, plan, pending)
  return { agenda: plan, posted }
}
