import { describe, expect, it } from 'vitest'
import type { BotAgent } from '../bot-types'
import {
  BUILTIN_TEAM_PRESET_IDS,
  BUILTIN_TEAM_PRESETS,
  getBuiltinTeamPreset,
  renderTeamPresetSlotSoul
} from './builtin-team-presets'
import type { AgentCapabilityTag, LocalAgentProbeResult } from './local-agent-probe'
import { parseStructuredRoleSoul } from './structured-role-soul'
import { bindTeamPresetSlots } from './team-preset-slot-binding'

function makeProbe(
  agent: BotAgent,
  status: LocalAgentProbeResult['status'],
  capabilityTags: AgentCapabilityTag[],
  extra: Partial<LocalAgentProbeResult> = {}
): LocalAgentProbeResult {
  return {
    agent,
    displayName: agent.toUpperCase(),
    hostId: 'local',
    status,
    models: [],
    capabilityTags,
    probedAt: 1_700_000_000_000,
    ...extra
  }
}

describe('team-preset-slot-binding', () => {
  it('blocks with actionable login or install guidance when zero agents are ready', () => {
    const squad = getBuiltinTeamPreset('hardcore-engineering')!
    const withNeedsAuth = bindTeamPresetSlots(squad.slots, [
      makeProbe('claude', 'needs-auth', ['reasoning', 'coding'], { loginCommand: 'claude login' }),
      makeProbe('codex', 'missing', ['coding'])
    ])
    expect(withNeedsAuth.status).toBe('blocked')
    expect(withNeedsAuth.guidanceCode).toBe('no-ready-agents')
    expect(withNeedsAuth.bindings).toEqual([])
    expect(withNeedsAuth.heterogeneousCoverage).toEqual({
      requestedPairs: 1,
      satisfiedPairs: 0,
      distinctReadyAgents: 0,
      distinctAssignedAgents: 0,
      fullCoverage: false
    })
    expect(withNeedsAuth.guidance.en).toContain('claude login')
    expect(withNeedsAuth.guidance.zh).toContain('claude login')

    const allMissing = bindTeamPresetSlots(squad.slots, [
      makeProbe('claude', 'missing', ['reasoning', 'coding'])
    ])
    expect(allMissing.status).toBe('blocked')
    expect(allMissing.guidance.en).toContain('Install at least one local CLI')
  })

  it('falls back gracefully to a single ready agent with cross-model guidance', () => {
    const squad = getBuiltinTeamPreset('hardcore-engineering')!
    const plan = bindTeamPresetSlots(squad.slots, [
      makeProbe('claude', 'ready', ['reasoning', 'coding', 'multimodal']),
      makeProbe('codex', 'needs-auth', ['coding', 'reasoning'])
    ])

    expect(plan.status).toBe('ready')
    if (plan.status !== 'ready') {
      return
    }
    expect(plan.guidanceCode).toBe('single-ready-agent')
    expect(plan.bindings.map((binding) => binding.agent)).toEqual([
      'claude',
      'claude',
      'claude',
      'claude'
    ])
    expect(plan.bindings.every((binding) => binding.source === 'fallback')).toBe(true)
    expect(plan.heterogeneousCoverage).toEqual({
      requestedPairs: 1,
      satisfiedPairs: 0,
      distinctReadyAgents: 1,
      distinctAssignedAgents: 1,
      fullCoverage: false
    })
    expect(plan.guidance.zh).toContain('跨模型交叉评审')
  })

  it('assigns heterogeneous providers deterministically regardless of probe input order', () => {
    const squad = getBuiltinTeamPreset('hardcore-engineering')!
    const claude = makeProbe('claude', 'ready', ['reasoning', 'coding', 'multimodal'])
    const codex = makeProbe('codex', 'ready', ['coding', 'reasoning'])
    const antigravity = makeProbe('antigravity', 'ready', ['multimodal', 'reasoning'])

    const planA = bindTeamPresetSlots(squad.slots, [claude, codex, antigravity])
    const planB = bindTeamPresetSlots(squad.slots, [antigravity, codex, claude])

    expect(planA.status).toBe('ready')
    expect(planB.status).toBe('ready')
    if (planA.status !== 'ready' || planB.status !== 'ready') {
      return
    }

    expect(planA.bindings).toEqual(planB.bindings)
    const backend = planA.bindings.find((entry) => entry.slotId === 'backend')!
    const reviewer = planA.bindings.find((entry) => entry.slotId === 'reviewer')!
    expect(reviewer.agent).not.toBe(backend.agent)
    expect(reviewer.heterogeneousFrom).toBe('backend')
    expect(reviewer.heterogeneousSatisfied).toBe(true)
    expect(planA.heterogeneousCoverage.fullCoverage).toBe(true)
    expect(planA.guidanceCode).toBe('heterogeneous-ready')
  })

  it('respects valid overrides, ignores non-ready overrides, and resolves reverse-order dependencies', () => {
    const blitz = getBuiltinTeamPreset('solo-fullstack-blitz')!
    const reversedSlots = blitz.slots.toReversed()
    const probes = [
      makeProbe('claude', 'ready', ['reasoning', 'coding']),
      makeProbe('codex', 'ready', ['coding', 'reasoning']),
      makeProbe('kimi', 'missing', ['fast'])
    ]

    const reversedPlan = bindTeamPresetSlots(reversedSlots, probes, {
      overrides: {
        fullstack: { agent: 'codex', model: 'gpt-5-codex', effort: 'high' },
        reviewer: { agent: 'kimi' }
      }
    })

    expect(reversedPlan.status).toBe('ready')
    if (reversedPlan.status !== 'ready') {
      return
    }
    expect(reversedPlan.bindings.map((entry) => entry.slotId)).toEqual(['reviewer', 'fullstack'])
    const fullstack = reversedPlan.bindings.find((entry) => entry.slotId === 'fullstack')!
    const reviewer = reversedPlan.bindings.find((entry) => entry.slotId === 'reviewer')!
    expect(fullstack.agent).toBe('codex')
    expect(fullstack.model).toBe('gpt-5-codex')
    expect(fullstack.effort).toBe('high')
    expect(fullstack.source).toBe('override')
    expect(reviewer.agent).toBe('claude')
    expect(reviewer.source).toBe('auto')
    expect(reviewer.heterogeneousSatisfied).toBe(true)

    const collidingOverrides = bindTeamPresetSlots(blitz.slots, probes, {
      overrides: {
        fullstack: { agent: 'claude' },
        reviewer: { agent: 'claude' }
      }
    })
    expect(collidingOverrides.status).toBe('ready')
    if (collidingOverrides.status === 'ready') {
      expect(collidingOverrides.guidanceCode).toBe('partial-heterogeneous')
      expect(collidingOverrides.heterogeneousCoverage.satisfiedPairs).toBe(0)
      expect(collidingOverrides.heterogeneousCoverage.fullCoverage).toBe(false)
    }
  })

  it('ships all 6 bilingual built-in presets with stateless zero-slop souls and read-only audit safety', () => {
    expect(BUILTIN_TEAM_PRESETS.map((preset) => preset.id)).toEqual([...BUILTIN_TEAM_PRESET_IDS])
    const audit = getBuiltinTeamPreset('readonly-code-audit')!
    expect(audit.slots.every((slot) => slot.readOnly)).toBe(true)

    for (const preset of BUILTIN_TEAM_PRESETS) {
      for (const slot of preset.slots) {
        for (const locale of ['zh', 'en'] as const) {
          const soul = renderTeamPresetSlotSoul(slot, locale)
          const parsed = parseStructuredRoleSoul(soul)
          expect(parsed.name).toBe(slot.defaultName[locale])
          expect(parsed.summary).toBe(slot.roleSummary[locale])
          expect(parsed.readOnly).toBe(slot.readOnly)
          expect(parsed.boundaries.some((line) => /memory|长期记忆/i.test(line))).toBe(true)
        }
      }
    }
  })
})
