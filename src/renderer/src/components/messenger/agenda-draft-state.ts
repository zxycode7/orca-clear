import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  isHeterogeneousReviewer,
  recommendAdversarialReviewers,
  type AgentModelIdentity,
  type ReviewerCandidate
} from '../../../../shared/bots/adversarial-heterogeneity'
import {
  effectiveAgendaBudget,
  type AdversarialLens,
  type AgendaBudget,
  type ProjectAgenda
} from '../../../../shared/bots/project-agenda'
import type { StructuredAgendaAdversarialConfig } from '../../../../shared/bots/project-agenda-rpc'

export type DraftReviewerSlot = {
  id: string
  memberId: string
  lens: AdversarialLens
}

export type DraftAgendaApprovalState = {
  disabledGates: Record<string, boolean>
  removedGates: Record<string, boolean>
  maxAutoRepairRounds: number
  maxItemGateRetries: number
  maxTotalTurns: string
  maxDurationMinutes: string
  adversarialEnabled: boolean
  reviewers: DraftReviewerSlot[]
}

export function gateKey(itemNumber: number, gateId: string): string {
  return `${itemNumber}:${gateId}`
}

export function buildRoomReviewerCandidates(
  group: BotGroup,
  bots: readonly Bot[],
  plan: ProjectAgenda
): { candidates: ReviewerCandidate[]; implementers: AgentModelIdentity[] } {
  const implementerIds = new Set(plan.items.map((item) => item.owner.id))
  const candidates: ReviewerCandidate[] = []
  const byId = new Map<string, ReviewerCandidate>()

  for (const member of group.members) {
    const bot = bots.find((entry) => entry.hostId === group.hostId && entry.id === member.botId)
    if (bot?.paused) {
      continue
    }
    const agent = member.profile?.agent ?? bot?.agent ?? 'unknown'
    const model = member.profile?.launch?.model ?? bot?.launch?.model
    const candidate: ReviewerCandidate = {
      id: member.botId,
      name: bot?.name ?? member.botId,
      agent,
      ...(model ? { model } : {}),
      readOnly: member.profile?.readOnly === true,
      soul: member.profile?.soul,
      isImplementer: implementerIds.has(member.botId)
    }
    candidates.push(candidate)
    byId.set(candidate.id, candidate)
  }

  const allOwners = plan.items.map((item) => {
    const found = byId.get(item.owner.id)
    return {
      agent: found?.agent ?? 'unknown',
      ...(found?.model ? { model: found.model } : {}),
      readOnly: found?.readOnly === true
    }
  })
  const writable = allOwners.filter((entry) => !entry.readOnly)
  const source = writable.length > 0 ? writable : allOwners
  const implementers: AgentModelIdentity[] = source.map(({ agent, model }) => ({
    agent,
    ...(model ? { model } : {})
  }))

  return { candidates, implementers }
}

export function createInitialDraftState(
  plan: ProjectAgenda,
  candidates: readonly ReviewerCandidate[],
  implementers: readonly AgentModelIdentity[]
): DraftAgendaApprovalState {
  const budget = effectiveAgendaBudget(plan)
  const disabledGates: Record<string, boolean> = {}
  for (let index = 0; index < plan.items.length; index++) {
    for (const gate of plan.items[index].gates ?? []) {
      if (gate.disabled) {
        disabledGates[gateKey(index + 1, gate.id)] = true
      }
    }
  }
  const existingReviewers: DraftReviewerSlot[] =
    plan.adversarial?.reviewers.map((entry, idx) => ({
      id: entry.reviewerId || `rev-${idx + 1}`,
      memberId: entry.member.id,
      lens: entry.lens
    })) ?? []
  const recommended =
    existingReviewers.length > 0
      ? existingReviewers
      : recommendAdversarialReviewers(candidates, implementers, Math.min(2, candidates.length)).map(
          (slot, idx) => ({
            id: `rev-${idx + 1}`,
            memberId: slot.memberId,
            lens: slot.lens
          })
        )

  return {
    disabledGates,
    removedGates: {},
    maxAutoRepairRounds: budget.maxAutoRepairRounds,
    maxItemGateRetries: budget.maxItemGateRetries,
    maxTotalTurns: budget.maxTotalTurns !== undefined ? String(budget.maxTotalTurns) : '',
    maxDurationMinutes:
      budget.maxDurationMs !== undefined ? String(Math.round(budget.maxDurationMs / 60_000)) : '',
    adversarialEnabled: plan.adversarial?.enabled ?? false,
    reviewers: recommended
  }
}

export function buildApprovalPayloadOptions(
  plan: ProjectAgenda,
  state: DraftAgendaApprovalState
): {
  budget: Partial<AgendaBudget>
  gateOverrides: { itemNumber: number; disabledGateIds?: string[]; removeGateIds?: string[] }[]
  adversarial: StructuredAgendaAdversarialConfig
} {
  const parsedTurns = Number.parseInt(state.maxTotalTurns.trim(), 10)
  const parsedMinutes = Number.parseInt(state.maxDurationMinutes.trim(), 10)
  const budget: Partial<AgendaBudget> = {
    maxAutoRepairRounds: Math.max(0, Math.min(5, Math.floor(state.maxAutoRepairRounds))),
    maxItemGateRetries: Math.max(0, Math.min(5, Math.floor(state.maxItemGateRetries))),
    ...(Number.isFinite(parsedTurns) && parsedTurns >= 1
      ? { maxTotalTurns: Math.min(256, parsedTurns) }
      : {}),
    ...(Number.isFinite(parsedMinutes) && parsedMinutes >= 1
      ? { maxDurationMs: Math.min(86_400_000, Math.max(30_000, parsedMinutes * 60_000)) }
      : {})
  }

  const gateOverrides: {
    itemNumber: number
    disabledGateIds?: string[]
    removeGateIds?: string[]
  }[] = []
  for (let index = 0; index < plan.items.length; index++) {
    const itemNumber = index + 1
    const gates = plan.items[index].gates ?? []
    if (gates.length === 0) {
      continue
    }
    const disabledGateIds = gates
      .filter(
        (gate) =>
          !state.removedGates[gateKey(itemNumber, gate.id)] &&
          Boolean(state.disabledGates[gateKey(itemNumber, gate.id)])
      )
      .map((gate) => gate.id)
    const removeGateIds = gates
      .filter((gate) => Boolean(state.removedGates[gateKey(itemNumber, gate.id)]))
      .map((gate) => gate.id)
    if (disabledGateIds.length > 0 || removeGateIds.length > 0) {
      gateOverrides.push({
        itemNumber,
        ...(disabledGateIds.length > 0 ? { disabledGateIds } : {}),
        ...(removeGateIds.length > 0 ? { removeGateIds } : {})
      })
    }
  }

  const adversarial: StructuredAgendaAdversarialConfig = state.adversarialEnabled
    ? {
        enabled: true,
        reviewers: state.reviewers.slice(0, 3).map((slot, index) => ({
          reviewerId: `rev-${index + 1}`,
          member: slot.memberId,
          lens: slot.lens
        }))
      }
    : { enabled: false, reviewers: [] }

  return { budget, gateOverrides, adversarial }
}

export function evaluateSlotHeterogeneity(
  slot: DraftReviewerSlot,
  candidates: readonly ReviewerCandidate[],
  implementers: readonly AgentModelIdentity[]
): { candidate: ReviewerCandidate | undefined; heterogeneous: boolean } {
  const candidate = candidates.find((entry) => entry.id === slot.memberId)
  if (!candidate) {
    return { candidate: undefined, heterogeneous: false }
  }
  return {
    candidate,
    heterogeneous: isHeterogeneousReviewer(candidate, implementers)
  }
}
