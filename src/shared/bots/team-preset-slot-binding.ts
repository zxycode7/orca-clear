import { BOT_NEW_AGENT_PRIORITY, type BotAgent } from '../bot-types'
import type { LocalizedText, TeamPresetSlot } from './builtin-team-preset-types'
import type { AgentCapabilityTag, LocalAgentProbeResult } from './local-agent-probe'

export type SlotBindingOverride = { agent: BotAgent; model?: string; effort?: string }
export type SlotBindingOverrides = Readonly<Partial<Record<string, SlotBindingOverride>>>
export type TeamPresetSlotBindingOptions = {
  overrides?: SlotBindingOverrides
  preferredDefaultAgent?: BotAgent
}

export type BoundTeamPresetSlot = {
  slotId: string
  agent: BotAgent
  displayName: string
  model?: string
  effort?: string
  matchedCapabilities: AgentCapabilityTag[]
  heterogeneousFrom?: string
  heterogeneousSatisfied: boolean
  source: 'override' | 'auto' | 'fallback'
}

export type HeterogeneousCoverage = {
  requestedPairs: number
  satisfiedPairs: number
  distinctReadyAgents: number
  distinctAssignedAgents: number
  fullCoverage: boolean
}

type BindingPlanBase = {
  readyAgents: readonly LocalAgentProbeResult[]
  needsAuthAgents: readonly LocalAgentProbeResult[]
  missingAgents: readonly LocalAgentProbeResult[]
  heterogeneousCoverage: HeterogeneousCoverage
  guidance: LocalizedText
}

export type TeamPresetSlotBindingPlan =
  | (BindingPlanBase & {
      status: 'blocked'
      bindings: readonly []
      guidanceCode: 'no-ready-agents'
    })
  | (BindingPlanBase & {
      status: 'ready'
      bindings: readonly BoundTeamPresetSlot[]
      guidanceCode: 'single-ready-agent' | 'heterogeneous-ready' | 'partial-heterogeneous'
    })

const STATUS_RANK: Readonly<Record<LocalAgentProbeResult['status'], number>> = {
  ready: 0,
  'needs-auth': 1,
  error: 2,
  missing: 3
}
const PRIORITY_INDEX: ReadonlyMap<BotAgent, number> = new Map(
  BOT_NEW_AGENT_PRIORITY.map((agent, index) => [agent, index])
)
const agentPriority = (agent: BotAgent): number =>
  PRIORITY_INDEX.get(agent) ?? BOT_NEW_AGENT_PRIORITY.length

function partitionProbes(probes: readonly LocalAgentProbeResult[]) {
  const bestByAgent = new Map<BotAgent, LocalAgentProbeResult>()
  for (const probe of probes) {
    const existing = bestByAgent.get(probe.agent)
    if (!existing || STATUS_RANK[probe.status] < STATUS_RANK[existing.status]) {
      bestByAgent.set(probe.agent, probe)
    }
  }
  const unique = [...bestByAgent.values()].sort(
    (left, right) =>
      agentPriority(left.agent) - agentPriority(right.agent) ||
      left.agent.localeCompare(right.agent)
  )
  return {
    readyAgents: unique.filter((entry) => entry.status === 'ready'),
    needsAuthAgents: unique.filter((entry) => entry.status === 'needs-auth'),
    missingAgents: unique.filter((entry) => entry.status === 'missing')
  }
}

function orderSlotsForBinding(slots: readonly TeamPresetSlot[]): TeamPresetSlot[] {
  const byId = new Map(slots.map((slot) => [slot.slotId, slot]))
  const done = new Set<string>()
  const stack = new Set<string>()
  const ordered: TeamPresetSlot[] = []
  const visit = (slot: TeamPresetSlot): void => {
    if (done.has(slot.slotId) || stack.has(slot.slotId)) {
      return
    }
    stack.add(slot.slotId)
    const dep =
      slot.preferDifferentProviderFrom && slot.preferDifferentProviderFrom !== slot.slotId
        ? byId.get(slot.preferDifferentProviderFrom)
        : undefined
    if (dep) {
      visit(dep)
    }
    stack.delete(slot.slotId)
    done.add(slot.slotId)
    ordered.push(slot)
  }
  for (const slot of slots) {
    visit(slot)
  }
  return ordered
}

function capabilityMatch(
  preferred: readonly AgentCapabilityTag[],
  tags: readonly AgentCapabilityTag[]
) {
  const tagSet = new Set(tags)
  const matched: AgentCapabilityTag[] = []
  let score = 0
  for (let i = 0; i < preferred.length; i += 1) {
    if (tagSet.has(preferred[i])) {
      matched.push(preferred[i])
      score += 10 + (preferred.length - i)
    }
  }
  return { score, matched }
}

function selectCandidate(
  slot: TeamPresetSlot,
  readyAgents: readonly LocalAgentProbeResult[],
  avoidAgent: BotAgent | undefined,
  counts: ReadonlyMap<BotAgent, number>,
  defaultAgent: BotAgent | undefined
): LocalAgentProbeResult {
  let best = readyAgents[0]
  let bestScore: readonly number[] | null = null
  for (const candidate of readyAgents) {
    const score = [
      avoidAgent && readyAgents.length >= 2 && candidate.agent !== avoidAgent ? 1 : 0,
      capabilityMatch(slot.preferredCapabilities, candidate.capabilityTags).score,
      slot.isLead && defaultAgent === candidate.agent ? 1 : 0,
      -(counts.get(candidate.agent) ?? 0),
      -agentPriority(candidate.agent)
    ] as const
    const better =
      !bestScore ||
      score.some(
        (value, idx) =>
          value !== bestScore![idx] &&
          value > bestScore![idx] &&
          score.slice(0, idx).every((prev, prevIdx) => prev === bestScore![prevIdx])
      )
    if (better) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

function blockedGuidance(needsAuthAgents: readonly LocalAgentProbeResult[]): LocalizedText {
  const first = needsAuthAgents[0]
  if (!first) {
    return {
      zh: '当前主机暂无就绪的本地 Agent。请先安装至少一款本地 CLI（如 Claude Code、Codex 或 OpenCode）后重新探测。',
      en: 'No ready local agents detected on this host. Install at least one local CLI (such as Claude Code, Codex, or OpenCode) and re-probe.'
    }
  }
  return {
    zh: `检测到 ${needsAuthAgents.length} 个已安装但待登录的本地 Agent，先登录 ${first.displayName}${first.loginCommand ? `（运行 \`${first.loginCommand}\`）` : ''} 即可组建团队。`,
    en: `Detected ${needsAuthAgents.length} installed agent(s) awaiting sign-in. Sign in to ${first.displayName}${first.loginCommand ? ` by running \`${first.loginCommand}\`` : ''} to create this team.`
  }
}

function readyGuidance(
  readyAgents: readonly LocalAgentProbeResult[],
  coverage: HeterogeneousCoverage
): {
  guidanceCode: 'single-ready-agent' | 'heterogeneous-ready' | 'partial-heterogeneous'
  guidance: LocalizedText
} {
  if (readyAgents.length === 1) {
    const sole = readyAgents[0]
    return {
      guidanceCode: 'single-ready-agent',
      guidance: {
        zh: `已将全部角色回退到当前唯一就绪 Agent（${sole.displayName}）；再接入一个其他本地 Agent 可开启跨模型交叉评审。`,
        en: `All roles bound to your single ready agent (${sole.displayName}). Connect one more local agent to enable cross-model review.`
      }
    }
  }
  if (coverage.fullCoverage) {
    return {
      guidanceCode: 'heterogeneous-ready',
      guidance: {
        zh: `已按能力与异构规则自动分配 ${coverage.distinctAssignedAgents} 款本机就绪 Agent，可直接组建或在创建前逐项微调。`,
        en: `Assigned ${coverage.distinctAssignedAgents} ready local agents across roles with cross-provider coverage. Adjust any slot before creating.`
      }
    }
  }
  return {
    guidanceCode: 'partial-heterogeneous',
    guidance: {
      zh: `当前满足 ${coverage.satisfiedPairs}/${coverage.requestedPairs} 组异构评审搭配；将关联审稿官切换为不同 Agent 可恢复跨模型校验。`,
      en: `${coverage.satisfiedPairs}/${coverage.requestedPairs} cross-provider review pairs satisfied; assign a different agent to paired reviewer slots for independent review.`
    }
  }
}

export function bindTeamPresetSlots(
  slots: readonly TeamPresetSlot[],
  probes: readonly LocalAgentProbeResult[],
  options: TeamPresetSlotBindingOptions = {}
): TeamPresetSlotBindingPlan {
  const { readyAgents, needsAuthAgents, missingAgents } = partitionProbes(probes)
  const slotIds = new Set(slots.map((slot) => slot.slotId))
  const validRef = (slot: TeamPresetSlot): string | undefined =>
    slot.preferDifferentProviderFrom &&
    slot.preferDifferentProviderFrom !== slot.slotId &&
    slotIds.has(slot.preferDifferentProviderFrom)
      ? slot.preferDifferentProviderFrom
      : undefined
  const requestedPairs = slots.filter((slot) => validRef(slot) !== undefined).length

  if (readyAgents.length === 0) {
    return {
      status: 'blocked',
      readyAgents,
      needsAuthAgents,
      missingAgents,
      bindings: [],
      heterogeneousCoverage: {
        requestedPairs,
        satisfiedPairs: 0,
        distinctReadyAgents: 0,
        distinctAssignedAgents: 0,
        fullCoverage: false
      },
      guidanceCode: 'no-ready-agents',
      guidance: blockedGuidance(needsAuthAgents)
    }
  }

  const readyByAgent = new Map(readyAgents.map((probe) => [probe.agent, probe]))
  const assigned = new Map<
    string,
    {
      probe: LocalAgentProbeResult
      override?: SlotBindingOverride
      source: BoundTeamPresetSlot['source']
    }
  >()
  const counts = new Map<BotAgent, number>()

  for (const slot of slots) {
    const override = options.overrides?.[slot.slotId]
    const matched = override ? readyByAgent.get(override.agent) : undefined
    if (override && matched) {
      assigned.set(slot.slotId, { probe: matched, override, source: 'override' })
      counts.set(matched.agent, (counts.get(matched.agent) ?? 0) + 1)
    }
  }

  for (const slot of orderSlotsForBinding(slots)) {
    if (assigned.has(slot.slotId)) {
      continue
    }
    const avoid = slot.preferDifferentProviderFrom
      ? assigned.get(slot.preferDifferentProviderFrom)?.probe.agent
      : undefined
    const chosen = selectCandidate(slot, readyAgents, avoid, counts, options.preferredDefaultAgent)
    assigned.set(slot.slotId, {
      probe: chosen,
      source: readyAgents.length === 1 ? 'fallback' : 'auto'
    })
    counts.set(chosen.agent, (counts.get(chosen.agent) ?? 0) + 1)
  }

  let satisfiedPairs = 0
  const distinctAssigned = new Set<BotAgent>()
  const bindings: BoundTeamPresetSlot[] = slots.map((slot) => {
    const entry = assigned.get(slot.slotId)!
    distinctAssigned.add(entry.probe.agent)
    const refSlotId = validRef(slot)
    const refAgent = refSlotId ? assigned.get(refSlotId)?.probe.agent : undefined
    const heterogeneousSatisfied = refAgent === undefined || entry.probe.agent !== refAgent
    if (refSlotId !== undefined && heterogeneousSatisfied) {
      satisfiedPairs += 1
    }
    return {
      slotId: slot.slotId,
      agent: entry.probe.agent,
      displayName: entry.probe.displayName,
      ...(entry.override?.model ? { model: entry.override.model } : {}),
      ...(entry.override?.effort ? { effort: entry.override.effort } : {}),
      matchedCapabilities: capabilityMatch(slot.preferredCapabilities, entry.probe.capabilityTags)
        .matched,
      ...(refSlotId ? { heterogeneousFrom: refSlotId } : {}),
      heterogeneousSatisfied,
      source: entry.source
    }
  })

  const heterogeneousCoverage: HeterogeneousCoverage = {
    requestedPairs,
    satisfiedPairs,
    distinctReadyAgents: readyAgents.length,
    distinctAssignedAgents: distinctAssigned.size,
    fullCoverage: requestedPairs === 0 || satisfiedPairs === requestedPairs
  }

  return {
    status: 'ready',
    readyAgents,
    needsAuthAgents,
    missingAgents,
    bindings,
    heterogeneousCoverage,
    ...readyGuidance(readyAgents, heterogeneousCoverage)
  }
}
