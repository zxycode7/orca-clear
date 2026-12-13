import { describe, expect, it, vi } from 'vitest'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { BotGroup, BotGroupCreate } from '../../../../shared/bots/bot-group'
import type {
  LocalAgentProbeResponse,
  LocalAgentProbeResult
} from '../../../../shared/bots/local-agent-probe'
import { parseStructuredRoleSoul } from '../../../../shared/bots/structured-role-soul'
import type * as z from 'zod'
import type { RpcContext } from '../core'
import { createBotsOnboardingRpcMethods } from './bots-onboarding-methods'

function makeProbe(
  agent: BotAgent,
  status: LocalAgentProbeResult['status'],
  overrides: Partial<LocalAgentProbeResult> = {}
): LocalAgentProbeResult {
  const defaults: Record<
    string,
    { displayName: string; capabilityTags: LocalAgentProbeResult['capabilityTags']; login?: string }
  > = {
    claude: {
      displayName: 'Claude Code',
      capabilityTags: ['reasoning', 'coding', 'multimodal'],
      login: 'claude login'
    },
    codex: {
      displayName: 'Codex',
      capabilityTags: ['coding', 'reasoning'],
      login: 'codex login'
    },
    opencode: {
      displayName: 'OpenCode',
      capabilityTags: ['coding', 'fast', 'local-offline'],
      login: 'opencode auth login'
    }
  }
  const meta = defaults[agent] ?? { displayName: agent, capabilityTags: ['coding'] }
  return {
    agent,
    displayName: meta.displayName,
    hostId: 'local',
    status,
    ...(status === 'ready' ? { binaryPath: `/usr/local/bin/${agent}`, version: '1.2.3' } : {}),
    ...(meta.login ? { loginCommand: meta.login } : {}),
    installHint: `install ${agent}`,
    models: [],
    capabilityTags: meta.capabilityTags,
    probedAt: 1_700_000_000_000,
    ...overrides
  }
}

function makeProbeResponse(results: LocalAgentProbeResult[]): LocalAgentProbeResponse {
  return {
    hostId: 'local',
    probedAt: 1_700_000_000_000,
    cached: false,
    ttlMs: 60_000,
    results
  }
}

function makeRuntimeHarness(initialBots: Bot[] = []) {
  const bots = [...initialBots]
  const updateCalls: { botId: string; patch: Record<string, unknown> }[] = []
  const deleteCalls: { botId: string; deleteFolder?: boolean }[] = []
  let seq = 1

  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [...bots],
      create: vi.fn(async (input: { name: string; agent?: BotAgent; launch?: Bot['launch'] }) => {
        const created = makeTestBot({
          id: `bot-created-${seq++}`,
          name: input.name,
          agent: input.agent ?? 'claude',
          ...(input.launch ? { launch: input.launch } : {})
        })
        bots.push(created)
        return created
      }),
      update: vi.fn(async (botId: string, patch: Record<string, unknown>) => {
        updateCalls.push({ botId, patch })
        const idx = bots.findIndex((entry) => entry.id === botId)
        const updated = { ...bots[idx], ...patch } as Bot
        bots[idx] = updated
        return updated
      }),
      delete: vi.fn(async (params: { botId: string; deleteFolder?: boolean }) => {
        deleteCalls.push(params)
        const idx = bots.findIndex((entry) => entry.id === params.botId)
        if (idx !== -1) {
          bots.splice(idx, 1)
        }
        return { deleted: true }
      })
    },
    requireStore: () => ({ getSettings: () => ({ defaultTuiAgent: 'claude' }) })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: onboarding methods only access these runtime fields.
  } as unknown as RpcContext['runtime']

  return { runtime, bots, updateCalls, deleteCalls }
}

function makeCreatedGroup(input: z.infer<typeof BotGroupCreate>): BotGroup {
  return {
    id: 'group-preset-1',
    name: input.name,
    hostId: 'local',
    projectId: input.projectId,
    projectHostId: input.projectHostId ?? 'local',
    conversationKind: input.conversationKind ?? 'task',
    revision: 1,
    folder: 'group-preset',
    folderWorkspaceId: 'ws-group-1',
    createdAt: 1_700_000_000_000,
    members: input.botIds.map((botId, i) => ({
      botId,
      sessionId: `bot-group-member-${i + 1}`,
      profile: input.memberProfiles?.[i]
        ? {
            soul: input.memberProfiles[i].soul ?? '',
            agent: input.memberProfiles[i].agent ?? 'claude',
            ...(input.memberProfiles[i].readOnly ? { readOnly: true } : {}),
            version: 1
          }
        : undefined
    })),
    replyMode: input.replyMode ?? { kind: 'bot', botId: input.botIds[0] }
  }
}

describe('createBotsOnboardingRpcMethods', () => {
  it('probes local agents with normalized hostId and rejects invalid host ids', async () => {
    const probeLocalAgents = vi.fn(async ({ hostId, refresh }) => ({
      ...makeProbeResponse([makeProbe('claude', 'ready')]),
      hostId: hostId ?? 'local',
      cached: !refresh
    }))
    const [probeMethod] = createBotsOnboardingRpcMethods({ probeLocalAgents })
    const { runtime } = makeRuntimeHarness()

    const res = await probeMethod.handler(
      { refresh: true },
      { caller: { kind: 'desktop' }, runtime }
    )
    expect(probeLocalAgents).toHaveBeenCalledWith({ hostId: 'local', refresh: true })
    expect(res.results).toHaveLength(1)

    await expect(
      probeMethod.handler(
        { hostId: 'bad host with spaces' },
        { caller: { kind: 'desktop' }, runtime }
      )
    ).rejects.toThrow('Invalid execution host')
  })

  it('rejects non-owner callers and invalid projects before probing or creating bots', async () => {
    const probeLocalAgents = vi.fn(async () => makeProbeResponse([makeProbe('claude', 'ready')]))
    const validateProject = vi.fn(async () => {
      throw new Error('The selected project folder is unavailable on its host.')
    })
    const [, createFromPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents,
      validateProject
    })
    const { runtime } = makeRuntimeHarness()

    await expect(
      createFromPreset.handler(
        { presetId: 'solo-fullstack-blitz', projectId: 'proj-1' },
        { caller: { kind: 'paired-device', deviceId: 'dev-1', agent: true }, runtime }
      )
    ).rejects.toThrow('Use the group chat as its human owner')

    await expect(
      createFromPreset.handler(
        { presetId: 'solo-fullstack-blitz', projectId: 'missing-proj' },
        { caller: { kind: 'desktop' }, runtime }
      )
    ).rejects.toThrow('unavailable on its host')

    expect(probeLocalAgents).not.toHaveBeenCalled()
    expect(runtime.bots.create).not.toHaveBeenCalled()
  })

  it('creates a heterogeneous stateless team with memory upkeep disabled and lead replyMode', async () => {
    const capturedGroupInputs: z.infer<typeof BotGroupCreate>[] = []
    const [, createFromPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents: async () =>
        makeProbeResponse([makeProbe('claude', 'ready'), makeProbe('codex', 'ready')]),
      validateProject: async (_runtime, projectId) => ({ id: projectId, hostId: 'local' }),
      createGroup: async (_runtime, input) => {
        capturedGroupInputs.push(input)
        return makeCreatedGroup(input)
      }
    })
    const { runtime, updateCalls } = makeRuntimeHarness()

    const result = await createFromPreset.handler(
      {
        presetId: 'solo-fullstack-blitz',
        projectId: 'orders-api',
        locale: 'en'
      },
      { caller: { kind: 'desktop' }, runtime }
    )

    expect(result.presetId).toBe('solo-fullstack-blitz')
    expect(result.heterogeneousCoverage.fullCoverage).toBe(true)
    expect(result.heterogeneousCoverage.distinctAssignedAgents).toBe(2)
    expect(result.createdBotIds).toHaveLength(2)
    expect(result.reusedBotIds).toHaveLength(0)

    // Every newly created preset member has overnight memory tidy-up and look-around turned off.
    expect(updateCalls).toEqual(
      result.createdBotIds.map((botId) => ({
        botId,
        patch: { tidyUp: { on: false }, lookAround: { on: false } }
      }))
    )

    expect(capturedGroupInputs).toHaveLength(1)
    const groupInput = capturedGroupInputs[0]
    expect(groupInput.conversationKind).toBe('task')
    expect(groupInput.replyMode).toEqual({ kind: 'bot', botId: result.slotMembers[0].botId })
    expect(groupInput.memberProfiles).toHaveLength(2)

    const [leadProfile, reviewerProfile] = groupInput.memberProfiles!
    expect(leadProfile.agent).not.toBe(reviewerProfile.agent)
    expect(leadProfile.readOnly).toBe(false)
    expect(reviewerProfile.readOnly).toBe(true)
    expect(parseStructuredRoleSoul(reviewerProfile.soul ?? '').readOnly).toBe(true)
  })

  it('downgrades host-enforced readOnly safely for providers without host read-only tools while keeping SOUL read-only policy', async () => {
    const capturedGroupInputs: z.infer<typeof BotGroupCreate>[] = []
    const [, createFromPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents: async () => makeProbeResponse([makeProbe('opencode', 'ready')]),
      validateProject: async (_runtime, projectId) => ({ id: projectId, hostId: 'local' }),
      createGroup: async (_runtime, input) => {
        capturedGroupInputs.push(input)
        return makeCreatedGroup(input)
      }
    })
    const { runtime } = makeRuntimeHarness()

    const result = await createFromPreset.handler(
      { presetId: 'readonly-code-audit', projectId: 'orders-api', locale: 'en' },
      { caller: { kind: 'desktop' }, runtime }
    )

    expect(result.guidanceCode).toBe('single-ready-agent')
    expect(result.slotMembers.every((member) => member.requestedReadOnly)).toBe(true)
    expect(result.slotMembers.every((member) => !member.hostEnforcedReadOnly)).toBe(true)
    for (const profile of capturedGroupInputs[0].memberProfiles!) {
      expect(profile.readOnly).toBe(false)
      expect(parseStructuredRoleSoul(profile.soul ?? '').readOnly).toBe(true)
    }
  })

  it('rejects unready agent overrides and zero-ready-agent probes with E_AGENT_NOT_READY', async () => {
    const [, createFromPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents: async () =>
        makeProbeResponse([makeProbe('claude', 'ready'), makeProbe('codex', 'needs-auth')]),
      validateProject: async (_runtime, projectId) => ({ id: projectId, hostId: 'local' })
    })
    const { runtime } = makeRuntimeHarness()

    await expect(
      createFromPreset.handler(
        {
          presetId: 'solo-fullstack-blitz',
          projectId: 'orders-api',
          locale: 'en',
          slotOverrides: [{ slotId: 'reviewer', agent: 'codex' }]
        },
        { caller: { kind: 'desktop' }, runtime }
      )
    ).rejects.toThrow('E_AGENT_NOT_READY')

    const [, blockedPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents: async () => makeProbeResponse([makeProbe('claude', 'needs-auth')]),
      validateProject: async (_runtime, projectId) => ({ id: projectId, hostId: 'local' })
    })
    await expect(
      blockedPreset.handler(
        { presetId: 'minimal-direct-pair', projectId: 'orders-api', locale: 'en' },
        { caller: { kind: 'desktop' }, runtime }
      )
    ).rejects.toThrow('E_AGENT_NOT_READY')
  })

  it('reuses matching local bots and rolls back newly created bots if group creation fails', async () => {
    const existingLead = makeTestBot({
      id: 'existing-lead',
      name: 'Fullstack Lead',
      agent: 'claude'
    })
    const [, createFromPreset] = createBotsOnboardingRpcMethods({
      probeLocalAgents: async () =>
        makeProbeResponse([makeProbe('claude', 'ready'), makeProbe('codex', 'ready')]),
      validateProject: async (_runtime, projectId) => ({ id: projectId, hostId: 'local' }),
      createGroup: async () => {
        throw new Error('simulated group store failure')
      }
    })
    const { runtime, bots, deleteCalls } = makeRuntimeHarness([existingLead])

    await expect(
      createFromPreset.handler(
        { presetId: 'solo-fullstack-blitz', projectId: 'orders-api', locale: 'en' },
        { caller: { kind: 'desktop' }, runtime }
      )
    ).rejects.toThrow('simulated group store failure')

    // Only the newly created reviewer bot was rolled back; the reused existing lead stays untouched.
    expect(deleteCalls).toEqual([{ botId: 'bot-created-1', deleteFolder: true }])
    expect(bots.map((bot) => bot.id)).toEqual(['existing-lead'])
  })
})
