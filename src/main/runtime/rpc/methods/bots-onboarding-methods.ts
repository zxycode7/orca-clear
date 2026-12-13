import type * as z from 'zod'
import { BOT_AGENTS } from '../../../../shared/bot-types'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import type { BotGroup, BotGroupCreate } from '../../../../shared/bots/bot-group'
import {
  getBuiltinTeamPreset,
  resolveTeamPresetLocale,
  type BuiltinTeamPresetId
} from '../../../../shared/bots/builtin-team-presets'
import {
  LocalAgentProbeParamsSchema,
  normalizeProbeHostId,
  type LocalAgentProbeResponse
} from '../../../../shared/bots/local-agent-probe'
import {
  bindTeamPresetSlots,
  type BoundTeamPresetSlot,
  type HeterogeneousCoverage
} from '../../../../shared/bots/team-preset-slot-binding'
import {
  getRepoExecutionHostId,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import {
  probeLocalAgents,
  type ProbeLocalAgentsInput
} from '../../../agent-launch/preflight/local-agent-probe-runner'
import { registeredChatProject } from '../../../bots/bot-chat-project'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'
import { assertBotGroupOwner } from './bot-groups'
import {
  BotGroupCreateFromPresetParamsSchema,
  prepareSlotOverrides,
  provisionPresetRoster,
  rollbackCreatedBots,
  type CreatedPresetSlotMember
} from './bots-preset-provisioning'

export {
  BotGroupCreateFromPresetParamsSchema,
  BotGroupPresetSlotOverrideSchema,
  type BotGroupCreateFromPresetParams,
  type BotGroupPresetSlotOverride,
  type CreatedPresetSlotMember
} from './bots-preset-provisioning'

export type BotGroupCreateFromPresetResult = {
  group: BotGroup
  presetId: BuiltinTeamPresetId
  bindings: readonly BoundTeamPresetSlot[]
  heterogeneousCoverage: HeterogeneousCoverage
  guidanceCode: 'single-ready-agent' | 'heterogeneous-ready' | 'partial-heterogeneous'
  guidance: string
  createdBotIds: string[]
  reusedBotIds: string[]
  slotMembers: CreatedPresetSlotMember[]
}

export type BotsOnboardingRpcDeps = {
  probeLocalAgents?: (input: ProbeLocalAgentsInput) => Promise<LocalAgentProbeResponse>
  validateProject?: (
    runtime: RpcContext['runtime'],
    projectId: string,
    projectHostId?: string
  ) => Promise<{ id: string; hostId: ExecutionHostId }>
  createGroup?: (
    runtime: RpcContext['runtime'],
    input: z.infer<typeof BotGroupCreate>
  ) => Promise<BotGroup>
}

function validateHostId(rawHostId?: string): ExecutionHostId {
  const normalized = normalizeProbeHostId(rawHostId)
  const validated = normalizeExecutionHostId(normalized)
  if (!validated) {
    throw new InvalidArgumentError(`Invalid execution host: ${normalized}`)
  }
  return validated
}

export function createBotsOnboardingRpcMethods(deps: BotsOnboardingRpcDeps = {}) {
  const runProbe = deps.probeLocalAgents ?? probeLocalAgents
  const validateProject =
    deps.validateProject ??
    (async (runtime, projectId, projectHostId) => {
      const repo = await registeredChatProject(runtime, projectId, projectHostId)
      return { id: repo.id, hostId: getRepoExecutionHostId(repo) }
    })
  const createGroup =
    deps.createGroup ?? ((runtime, input) => runtimeBotGroups(runtime).create(input))

  return [
    defineMethod({
      name: 'bots.agents.probe',
      permission: 'workspace',
      params: LocalAgentProbeParamsSchema,
      handler: async (params) =>
        runProbe({ hostId: validateHostId(params.hostId), refresh: params.refresh === true })
    }),
    defineMethod({
      name: 'bots.groups.createFromPreset',
      permission: 'workspace',
      params: BotGroupCreateFromPresetParamsSchema,
      handler: async (params, context): Promise<BotGroupCreateFromPresetResult> => {
        assertBotGroupOwner(context)
        const { runtime } = context
        runtime.bots.assertEnabled()

        const preset = getBuiltinTeamPreset(params.presetId)
        if (!preset) {
          throw new InvalidArgumentError(`Unknown team preset: ${params.presetId}`)
        }
        const locale = resolveTeamPresetLocale(params.locale)
        const project = await validateProject(
          runtime,
          params.projectId,
          validateHostId(params.projectHostId)
        )
        const probe = await runProbe({
          hostId: project.hostId,
          refresh: params.refreshProbe === true
        })
        const { bySlot, bindingOverrides } = prepareSlotOverrides(
          preset.slots,
          params.slotOverrides,
          probe.results,
          locale
        )
        const defaultTui =
          typeof runtime.requireStore === 'function'
            ? runtime.requireStore().getSettings().defaultTuiAgent
            : undefined
        const plan = bindTeamPresetSlots(preset.slots, probe.results, {
          overrides: bindingOverrides,
          preferredDefaultAgent: BOT_AGENTS.find((agent) => agent === defaultTui)
        })
        if (plan.status === 'blocked') {
          throw new InvalidArgumentError(`E_AGENT_NOT_READY: ${plan.guidance[locale]}`)
        }

        const roster = await provisionPresetRoster({
          runtime,
          preset,
          bindings: plan.bindings,
          bySlot,
          locale
        })
        try {
          const group = await createGroup(runtime, {
            ...(params.clientMutationId ? { clientMutationId: params.clientMutationId } : {}),
            name: (params.name?.trim() || preset.name[locale]).slice(0, BOT_GROUP_NAME_MAX_LENGTH),
            botIds: roster.slotMembers.map((member) => member.botId),
            projectId: project.id,
            projectHostId: project.hostId,
            conversationKind: preset.conversationKind,
            replyMode: { kind: 'bot', botId: roster.leadBotId },
            memberProfiles: roster.memberProfiles
          })
          return {
            group,
            presetId: preset.id,
            bindings: plan.bindings,
            heterogeneousCoverage: plan.heterogeneousCoverage,
            guidanceCode: plan.guidanceCode,
            guidance: plan.guidance[locale],
            createdBotIds: roster.createdBotIds,
            reusedBotIds: roster.reusedBotIds,
            slotMembers: roster.slotMembers
          }
        } catch (error) {
          await rollbackCreatedBots(runtime, roster.createdBotIds)
          throw error
        }
      }
    })
  ] as const
}

export const BOTS_ONBOARDING_RPC_METHODS = createBotsOnboardingRpcMethods()
