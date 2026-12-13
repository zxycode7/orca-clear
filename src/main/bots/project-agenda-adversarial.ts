import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import {
  isHeterogeneousReviewer,
  type AgentModelIdentity
} from '../../shared/bots/adversarial-heterogeneity'
import type {
  AdversarialReviewer,
  ProjectAgenda,
  ProjectAgendaItem
} from '../../shared/bots/project-agenda'
import {
  isAgendaParticipantAvailable,
  resolveEligibleAgendaMember
} from '../../shared/bots/project-agenda-graph-validation'
import {
  StructuredAgendaAdversarialConfigSchema,
  type StructuredAgendaAdversarialConfig
} from '../../shared/bots/project-agenda-rpc'
import { isReadOnlyProjectChatSession } from '../../shared/bots/project-chat-session-id'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { taskRunReservation } from './bot-task-turn'
import { buildReviewerPacket, latestDeliveryCommit } from './project-agenda-adversarial-staging'
import { remainingAgendaTurnAllowance, type AgendaDispatch } from './project-agenda-dispatch'

export {
  settleAdversarialReviewerTurn,
  submitAdversarialCritique,
  type SubmittedAdversarialCritique
} from './project-agenda-adversarial-critique'
export {
  buildLeadAdversarialSummary,
  consumeStagedAdversarialCritique
} from './project-agenda-adversarial-staging'

function memberIdentity(
  memberId: string,
  room: BotGroup,
  bots: readonly Bot[]
): AgentModelIdentity & { readOnly: boolean } {
  const member = room.members.find((entry) => entry.botId === memberId)
  const bot = bots.find((entry) => entry.id === memberId)
  const agent = member?.profile?.agent ?? bot?.agent ?? 'unknown'
  const model = member?.profile?.launch?.model ?? bot?.launch?.model
  return {
    agent,
    ...(model ? { model } : {}),
    readOnly: member?.profile?.readOnly === true
  }
}

export function collectWriteImplementerIdentities(
  items: readonly ProjectAgendaItem[],
  room: BotGroup,
  bots: readonly Bot[]
): AgentModelIdentity[] {
  const all = items.map((item) => memberIdentity(item.owner.id, room, bots))
  const writable = all.filter((entry) => !entry.readOnly)
  const source = writable.length > 0 ? writable : all
  return source.map(({ agent, model }) => ({ agent, ...(model ? { model } : {}) }))
}

export function resolveConfiguredAdversarialReviewers(
  config: StructuredAgendaAdversarialConfig,
  items: readonly ProjectAgendaItem[],
  room: BotGroup,
  bots: readonly Bot[],
  rootSequence: number
): AdversarialReviewer[] {
  if (!config.enabled) {
    return []
  }
  if (config.reviewers.length === 0 || config.reviewers.length > 3) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Adversarial review requires between 1 and 3 reviewers.'
    )
  }
  const implementers = collectWriteImplementerIdentities(items, room, bots)
  const seenIds = new Set<string>()
  const seenPairs = new Set<string>()
  return config.reviewers.map((entry, index) => {
    const reviewerId = entry.reviewerId?.trim() || `rev-${index + 1}`
    if (seenIds.has(reviewerId)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Duplicate adversarial reviewer id "${reviewerId}".`
      )
    }
    seenIds.add(reviewerId)
    const resolved = resolveEligibleAgendaMember(entry.member, room, bots)
    if (!isAgendaParticipantAvailable(room, bots, resolved.participant, rootSequence)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Adversarial reviewer "${resolved.participant.name}" is unavailable in this room.`
      )
    }
    const pairKey = `${resolved.participant.id}:${entry.lens}`
    if (seenPairs.has(pairKey)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Reviewer "${resolved.participant.name}" is already assigned lens "${entry.lens}".`
      )
    }
    seenPairs.add(pairKey)
    const identity = memberIdentity(resolved.participant.id, room, bots)
    return {
      reviewerId,
      member: resolved.participant,
      lens: entry.lens,
      agent: identity.agent,
      ...(identity.model ? { model: identity.model } : {}),
      heterogeneous: isHeterogeneousReviewer(identity, implementers)
    }
  })
}

export function buildAdversarialPlanState(
  config: StructuredAgendaAdversarialConfig,
  items: readonly ProjectAgendaItem[],
  room: BotGroup,
  bots: readonly Bot[],
  rootSequence: number
): ProjectAgenda['adversarial'] {
  return config.enabled
    ? {
        enabled: true,
        reviewers: resolveConfiguredAdversarialReviewers(config, items, room, bots, rootSequence),
        findings: [],
        passIndex: 0
      }
    : { enabled: false, reviewers: [], findings: [], passIndex: 0 }
}

export function attachProposedAdversarialConfig(
  rawPayload: unknown,
  plan: ProjectAgenda,
  room: BotGroup,
  bots: readonly Bot[],
  rootSequence: number
): void {
  if (
    !rawPayload ||
    typeof rawPayload !== 'object' ||
    !('adversarial' in rawPayload) ||
    rawPayload.adversarial === undefined
  ) {
    return
  }
  const parsed = StructuredAgendaAdversarialConfigSchema.safeParse(rawPayload.adversarial)
  if (!parsed.success) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      parsed.error.issues[0]?.message ?? 'Invalid adversarial review configuration.'
    )
  }
  plan.adversarial = buildAdversarialPlanState(parsed.data, plan.items, room, bots, rootSequence)
}

export function dispatchAdversarialReview(
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  now: number
): { kind: 'dispatched'; pending: AgendaDispatch[] } | { kind: 'fallback-lead-review' } {
  const adversarial = plan.adversarial
  if (!adversarial?.enabled || adversarial.reviewers.length === 0) {
    return { kind: 'fallback-lead-review' }
  }
  const implementers = collectWriteImplementerIdentities(plan.items, room, bots)
  const available: AdversarialReviewer[] = []
  const unavailable: AdversarialReviewer[] = []
  for (const reviewer of adversarial.reviewers) {
    const identity = memberIdentity(reviewer.member.id, room, bots)
    reviewer.agent = identity.agent
    reviewer.model = identity.model ?? undefined
    reviewer.heterogeneous = isHeterogeneousReviewer(identity, implementers)
    if (isAgendaParticipantAvailable(room, bots, reviewer.member, source.sequence)) {
      available.push(reviewer)
    } else {
      unavailable.push(reviewer)
    }
  }
  if (available.length === 0) {
    adversarial.passIndex = (adversarial.passIndex ?? 0) + 1
    adversarial.findings = []
    for (const reviewer of unavailable) {
      reviewer.dispatch = undefined
      reviewer.reported = true
      reviewer.failed = true
      reviewer.verdict = 'abstain'
      reviewer.note = 'Reviewer unavailable when adversarial review started.'
    }
    return { kind: 'fallback-lead-review' }
  }
  const allowance = remainingAgendaTurnAllowance(plan, now)
  if (allowance.exceeded || (allowance.allowed !== null && allowance.allowed < available.length)) {
    plan.phase = 'decision'
    plan.decisionReason = 'budget-exceeded'
    return { kind: 'dispatched', pending: [] }
  }

  const passIndex = (adversarial.passIndex ?? 0) + 1
  adversarial.passIndex = passIndex
  adversarial.findings = []
  for (const reviewer of unavailable) {
    reviewer.dispatch = undefined
    reviewer.reported = true
    reviewer.failed = true
    reviewer.verdict = 'abstain'
    reviewer.note = 'Reviewer unavailable when adversarial review started.'
  }

  const deliveryCommit = latestDeliveryCommit(source, plan)
  const pending: AgendaDispatch[] = []
  for (const reviewer of available) {
    const bot = bots.find((candidate) => candidate.id === reviewer.member.id)
    const member = room.members.find(
      (candidate) =>
        candidate.botId === reviewer.member.id && candidate.sessionId === reviewer.member.session
    )
    if (!bot || !member?.profile) {
      reviewer.dispatch = undefined
      reviewer.reported = true
      reviewer.failed = true
      reviewer.verdict = 'abstain'
      reviewer.note = 'Reviewer profile unavailable.'
      continue
    }
    const operationId = mintAgentSessionOperationId(now)
    const taskRun = taskRunReservation(room, member, bots, operationId, undefined, false, {
      forceReadOnly: true,
      adversarialStep: {
        planId: source.id,
        reviewerId: reviewer.reviewerId,
        lens: reviewer.lens,
        passIndex,
        heterogeneous: reviewer.heterogeneous,
        agent: reviewer.agent,
        ...(reviewer.model ? { model: reviewer.model } : {}),
        ...(deliveryCommit ? { deliveryCommit } : {})
      }
    })
    if (!isReadOnlyProjectChatSession(taskRun.sessionId)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        'Adversarial review turns must bind a read-only session.'
      )
    }
    const id = `agenda:${source.id}:${plan.round}:adv:${passIndex}:${reviewer.reviewerId}`
    reviewer.dispatch = id
    reviewer.reported = false
    reviewer.failed = false
    reviewer.verdict = undefined
    reviewer.note = undefined
    const turn: BotGroupTurn = {
      operationId,
      botId: bot.id,
      botName: bot.name,
      avatar: bot.avatar,
      ...(bot.avatarColor ? { avatarColor: bot.avatarColor } : {}),
      ...(bot.avatarOutfit ? { avatarOutfit: bot.avatarOutfit } : {}),
      agent: taskRun.agent,
      sessionId: taskRun.sessionId,
      memberSessionId: taskRun.memberSessionId,
      profileVersion: taskRun.profileVersion
    }
    pending.push({
      post: {
        id,
        text: buildReviewerPacket(source, plan, reviewer, passIndex),
        turns: [turn],
        groupId: room.id,
        threadId: source.threadId,
        taskId: room.id,
        rootRequestId: source.id,
        rootSequence: source.sequence,
        agendaStep: { plan: source.id },
        author: { kind: 'bot', id: plan.lead.id, name: plan.lead.name },
        createdAt: now
      },
      contexts: new Map([[operationId, taskRun.context]])
    })
  }
  if (pending.length === 0) {
    return { kind: 'fallback-lead-review' }
  }
  plan.phase = 'adversarial-review'
  plan.decisionReason = undefined
  return { kind: 'dispatched', pending }
}
