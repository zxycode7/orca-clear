import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import {
  activeItemGates,
  AgendaBudgetSchema,
  effectiveAgendaBudget,
  type AgendaBudget,
  type ProjectAgenda,
  type VerificationGate
} from '../../shared/bots/project-agenda'
import {
  isAgendaParticipantAvailable,
  validateAgendaDependencyGraph,
  validateVerificationGates
} from '../../shared/bots/project-agenda-graph-validation'
import type { StructuredAgendaAdversarialConfig } from '../../shared/bots/project-agenda-rpc'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import type { BotGroupRuntime } from './bot-group-runtime'
import {
  attachProposedAdversarialConfig,
  buildAdversarialPlanState
} from './project-agenda-adversarial'
import {
  assignAgendaItems,
  commitAgendaState,
  readyAgendaAssignments
} from './project-agenda-dispatch'
import {
  validateStructuredProposal,
  validateStructuredReport,
  validateStructuredReview,
  type ValidatedStructuredReport,
  type ValidatedStructuredReview
} from './project-agenda-protocol'
import { serializeStructuredReview, stageAgendaAction } from './project-agenda-staging-store'

export type ApproveAgendaGateOverride = {
  itemNumber: number
  disabledGateIds?: readonly string[]
  removeGateIds?: readonly string[]
  gates?: VerificationGate[]
}

export type ApproveAgendaOptions = {
  budget?: Partial<AgendaBudget>
  gateOverrides?: readonly ApproveAgendaGateOverride[]
  adversarial?: StructuredAgendaAdversarialConfig
  now?: number
}

function applyGateOverrides(
  plan: ProjectAgenda,
  overrides: readonly ApproveAgendaGateOverride[] | undefined
): void {
  if (!overrides?.length) {
    return
  }
  for (const override of overrides) {
    const item = plan.items[override.itemNumber - 1]
    if (!item) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Gate override targets unknown agenda item #${override.itemNumber}.`
      )
    }
    let nextGates = override.gates ? [...override.gates] : [...(item.gates ?? [])]
    if (override.removeGateIds?.length) {
      const removed = new Set(override.removeGateIds)
      nextGates = nextGates.filter((gate) => !removed.has(gate.id))
    }
    if (override.disabledGateIds?.length) {
      const disabled = new Set(override.disabledGateIds)
      nextGates = nextGates.map((gate) =>
        disabled.has(gate.id) ? { ...gate, disabled: true } : gate
      )
    }
    validateVerificationGates(nextGates, `item #${override.itemNumber}`)
    item.gates = nextGates.length > 0 ? nextGates : undefined
  }
}

export async function approveAgenda(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  threadId: string | undefined,
  planId: string,
  confirmation: Omit<BotGroupMessage, 'sequence'>,
  options: ApproveAgendaOptions = {}
) {
  const source = groups.store.message(planId)
  if (
    !source?.agenda ||
    source.groupId !== room.id ||
    source.threadId !== threadId ||
    source.agenda.phase !== 'draft'
  ) {
    throw new Error('This agenda is no longer awaiting confirmation in this chat.')
  }
  const plan = source.agenda
  if (
    ![plan.lead, ...plan.items.map((item) => item.owner)].every((who) =>
      isAgendaParticipantAvailable(room, bots, who, source.sequence)
    )
  ) {
    throw new Error('The room membership or availability changed. Ask for an updated agenda.')
  }

  if (options.budget) {
    plan.budget = AgendaBudgetSchema.parse({
      ...effectiveAgendaBudget(plan),
      ...options.budget
    })
  }
  applyGateOverrides(plan, options.gateOverrides)
  for (let index = 0; index < plan.items.length; index++) {
    validateVerificationGates(plan.items[index].gates, `item #${index + 1}`)
    const hasGates = activeItemGates(plan.items[index]).length > 0
    plan.items[index].gateState = hasGates ? 'idle' : undefined
    plan.items[index].gateRetries = hasGates ? 0 : undefined
  }
  validateAgendaDependencyGraph(plan.items)

  if (options.adversarial !== undefined) {
    plan.adversarial = buildAdversarialPlanState(
      options.adversarial,
      plan.items,
      room,
      bots,
      source.sequence
    )
  } else if (plan.adversarial?.enabled) {
    plan.adversarial = buildAdversarialPlanState(
      {
        enabled: true,
        reviewers: plan.adversarial.reviewers.map((entry) => ({
          reviewerId: entry.reviewerId,
          member: entry.member.id,
          lens: entry.lens
        }))
      },
      plan.items,
      room,
      bots,
      source.sequence
    )
  }

  const now = options.now ?? Date.now()
  plan.startedAt = now
  plan.turnsUsed = plan.turnsUsed ?? 0

  const pending = await assignAgendaItems(
    groups,
    room,
    bots,
    source,
    plan,
    readyAgendaAssignments(plan),
    now
  )
  let receipt!: BotGroupMessage
  let posted!: BotGroupMessage[]
  groups.store.transaction(() => {
    receipt = groups.store.append(confirmation)
    posted = commitAgendaState(groups, source, plan, pending)
  })
  return { receipt, posted }
}

export function submitStructuredAgendaProposal(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  message: BotGroupMessage,
  turn: BotGroupTurn,
  rawPayload: unknown,
  now = Date.now()
): ProjectAgenda {
  if (
    message.agendaStep ||
    message.author.kind !== 'owner' ||
    message.automationRun ||
    room.conversationKind !== 'task' ||
    !turn.memberSessionId
  ) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Agenda proposals can only be submitted during a task conversation lead turn.'
    )
  }
  const plan = validateStructuredProposal(rawPayload, room, bots, turn)
  attachProposedAdversarialConfig(rawPayload, plan, room, bots, message.sequence)
  if (!isAgendaParticipantAvailable(room, bots, plan.lead, message.sequence)) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'The lead member is no longer available.')
  }
  stageAgendaAction(groups, turn.operationId, room.id, { kind: 'propose', plan }, now)
  return plan
}

export function submitStructuredAgendaReport(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  rawPayload: unknown,
  now = Date.now()
): ValidatedStructuredReport {
  const step = message.agendaStep
  if (!step || step.item === undefined || !turn.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Agenda item reports must be submitted from an active agenda item turn.'
    )
  }
  const source = groups.store.message(step.plan)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== message.threadId) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Agenda "${step.plan}" was not found.`)
  }
  const report = validateStructuredReport(rawPayload, source.agenda, {
    botId: turn.botId,
    memberSessionId: turn.memberSessionId,
    messageId: message.id
  })
  if (report.itemIndex !== step.item) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Current turn is assigned to item #${step.item + 1}, not item #${report.itemNumber}.`
    )
  }
  stageAgendaAction(
    groups,
    turn.operationId,
    room.id,
    { kind: 'report', planId: source.id, report },
    now
  )
  return report
}

export function submitStructuredAgendaReview(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  rawPayload: unknown,
  now = Date.now()
): ValidatedStructuredReview {
  const step = message.agendaStep
  if (!step || step.item !== undefined || !turn.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Agenda reviews must be submitted during an active lead review turn.'
    )
  }
  const source = groups.store.message(step.plan)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== message.threadId) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Agenda "${step.plan}" was not found.`)
  }
  const review = validateStructuredReview(rawPayload, source.agenda, {
    botId: turn.botId,
    memberSessionId: turn.memberSessionId,
    messageId: message.id
  })
  stageAgendaAction(
    groups,
    turn.operationId,
    room.id,
    { kind: 'review', planId: source.id, review: serializeStructuredReview(review) },
    now
  )
  return review
}
