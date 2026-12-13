import type * as z from 'zod'
import type { Bot, BotAgent } from '../../../../shared/bot-types'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import type { BotGroupCreate } from '../../../../shared/bots/bot-group'
import { botLaunchFromChoices } from '../../../../shared/bots/bot-launch'
import { lookAroundSupported } from '../../../../shared/bots/bot-look-around'
import {
  renderTeamPresetSlotSoul,
  type BuiltinTeamPreset,
  type TeamPresetLocale,
  type TeamPresetSlot
} from '../../../../shared/bots/builtin-team-presets'
import type { LocalAgentProbeResult } from '../../../../shared/bots/local-agent-probe'
import { applyStructuredRoleFields } from '../../../../shared/bots/structured-role-soul'
import type {
  BoundTeamPresetSlot,
  SlotBindingOverride
} from '../../../../shared/bots/team-preset-slot-binding'
import {
  BotGroupCreateFromPresetParamsSchema,
  BotGroupPresetSlotOverrideSchema,
  type BotGroupCreateFromPresetParams,
  type BotGroupPresetSlotOverride
} from '../../../../shared/bots/team-preset-rpc-contracts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { InvalidArgumentError, type RpcContext } from '../core'

export {
  BotGroupCreateFromPresetParamsSchema,
  BotGroupPresetSlotOverrideSchema,
  type BotGroupCreateFromPresetParams,
  type BotGroupPresetSlotOverride
}

export type CreatedPresetSlotMember = {
  slotId: string
  botId: string
  name: string
  agent: BotAgent
  requestedReadOnly: boolean
  hostEnforcedReadOnly: boolean
}

export type ProvisionedPresetRoster = {
  createdBotIds: string[]
  reusedBotIds: string[]
  slotMembers: CreatedPresetSlotMember[]
  memberProfiles: NonNullable<z.infer<typeof BotGroupCreate>['memberProfiles']>
  leadBotId: string
}

function agentNotReadyMessage(
  slotId: string,
  agent: BotAgent,
  probe: LocalAgentProbeResult | undefined,
  locale: TeamPresetLocale
): string {
  const label = probe?.displayName ?? agent
  const hint =
    probe?.status === 'needs-auth' && probe.loginCommand
      ? locale === 'zh'
        ? `请先运行 \`${probe.loginCommand}\` 完成登录。`
        : `Run \`${probe.loginCommand}\` to sign in first.`
      : probe?.installHint
        ? `${locale === 'zh' ? '安装指引：' : 'Install hint: '}${probe.installHint}`
        : ''
  return (
    locale === 'zh'
      ? `E_AGENT_NOT_READY: 槽位 ${slotId} 指定的本地 Agent（${label}）未就绪。${hint}`
      : `E_AGENT_NOT_READY: Local agent ${label} for slot ${slotId} is not ready. ${hint}`
  ).trim()
}

export function prepareSlotOverrides(
  slots: readonly TeamPresetSlot[],
  overrides: readonly BotGroupPresetSlotOverride[] | undefined,
  probes: readonly LocalAgentProbeResult[],
  locale: TeamPresetLocale
): {
  bySlot: ReadonlyMap<string, BotGroupPresetSlotOverride>
  bindingOverrides: Record<string, SlotBindingOverride>
} {
  const known = new Set(slots.map((slot) => slot.slotId))
  const probeByAgent = new Map(probes.map((entry) => [entry.agent, entry]))
  const bySlot = new Map<string, BotGroupPresetSlotOverride>()
  const bindingOverrides: Record<string, SlotBindingOverride> = {}
  for (const ov of overrides ?? []) {
    if (!known.has(ov.slotId)) {
      throw new InvalidArgumentError(`Unknown preset slot: ${ov.slotId}`)
    }
    if (bySlot.has(ov.slotId)) {
      throw new InvalidArgumentError(`Duplicate preset slot override: ${ov.slotId}`)
    }
    bySlot.set(ov.slotId, ov)
    if (!ov.agent) {
      continue
    }
    const probe = probeByAgent.get(ov.agent)
    if (probe?.status !== 'ready') {
      throw new InvalidArgumentError(agentNotReadyMessage(ov.slotId, ov.agent, probe, locale))
    }
    bindingOverrides[ov.slotId] = {
      agent: ov.agent,
      ...(ov.model ? { model: ov.model } : {}),
      ...(ov.effort ? { effort: ov.effort } : {})
    }
  }
  return { bySlot, bindingOverrides }
}

function buildSlotSoul(
  slot: TeamPresetSlot,
  slotName: string,
  readOnly: boolean,
  locale: TeamPresetLocale,
  override?: BotGroupPresetSlotOverride
): string {
  const custom = override?.soul?.trim()
  const base = custom ? override!.soul! : renderTeamPresetSlotSoul(slot, locale, slotName)
  return override?.readOnly !== undefined && (readOnly !== slot.readOnly || custom)
    ? applyStructuredRoleFields(
        base,
        { readOnly },
        { fallbackName: slotName, headingLocale: locale }
      )
    : base
}

async function resolveStatelessSlotBot(
  runtime: RpcContext['runtime'],
  existing: readonly Bot[],
  used: Set<string>,
  slotName: string,
  agent: BotAgent,
  launch: ReturnType<typeof botLaunchFromChoices>,
  purpose: string
): Promise<{ bot: Bot; created: boolean }> {
  const match = existing.find(
    (bot) => !used.has(bot.id) && bot.name.trim().toLowerCase() === slotName.toLowerCase()
  )
  if (match) {
    used.add(match.id)
    return { bot: match, created: false }
  }
  let bot = await runtime.bots.create({
    name: slotName,
    agent,
    ...(launch ? { launch } : {}),
    seed: { purpose }
  })
  // Preset members stay stateless: turn off overnight memory tidy-up and background look-around.
  if (typeof runtime.bots.update === 'function') {
    bot = await runtime.bots.update(bot.id, { tidyUp: { on: false }, lookAround: { on: false } })
  }
  used.add(bot.id)
  return { bot, created: true }
}

export async function rollbackCreatedBots(
  runtime: RpcContext['runtime'],
  createdBotIds: readonly string[]
): Promise<void> {
  if (createdBotIds.length === 0 || typeof runtime.bots.delete !== 'function') {
    return
  }
  await Promise.allSettled(
    createdBotIds.map((botId) => runtime.bots.delete({ botId, deleteFolder: true }))
  )
}

export async function provisionPresetRoster(input: {
  runtime: RpcContext['runtime']
  preset: BuiltinTeamPreset
  bindings: readonly BoundTeamPresetSlot[]
  bySlot: ReadonlyMap<string, BotGroupPresetSlotOverride>
  locale: TeamPresetLocale
}): Promise<ProvisionedPresetRoster> {
  const { runtime, preset, bindings, bySlot, locale } = input
  const localBots = runtime.bots.list().filter((bot) => bot.hostId === LOCAL_EXECUTION_HOST_ID)
  const usedBotIds = new Set<string>()
  const createdBotIds: string[] = []
  const reusedBotIds: string[] = []
  const slotMembers: CreatedPresetSlotMember[] = []
  const memberProfiles: ProvisionedPresetRoster['memberProfiles'] = []
  let leadBotId: string | undefined

  try {
    for (let i = 0; i < preset.slots.length; i += 1) {
      const slot = preset.slots[i]
      const binding = bindings[i]
      const ov = bySlot.get(slot.slotId)
      const name = (ov?.name?.trim() || slot.defaultName[locale]).slice(
        0,
        BOT_GROUP_NAME_MAX_LENGTH
      )
      const requestedReadOnly = ov?.readOnly ?? slot.readOnly
      const hostEnforcedReadOnly = requestedReadOnly && lookAroundSupported(binding.agent)
      const model = ov?.model ?? binding.model
      const effort = ov?.effort ?? binding.effort
      const launch = botLaunchFromChoices({
        ...(model ? { model } : {}),
        ...(effort ? { options: { effort } } : {})
      })
      const { bot, created } = await resolveStatelessSlotBot(
        runtime,
        localBots,
        usedBotIds,
        name,
        binding.agent,
        launch,
        slot.roleSummary[locale]
      )
      ;(created ? createdBotIds : reusedBotIds).push(bot.id)
      if (slot.isLead && !leadBotId) {
        leadBotId = bot.id
      }
      slotMembers.push({
        slotId: slot.slotId,
        botId: bot.id,
        name,
        agent: binding.agent,
        requestedReadOnly,
        hostEnforcedReadOnly
      })
      memberProfiles.push({
        botId: bot.id,
        agent: binding.agent,
        soul: buildSlotSoul(slot, name, requestedReadOnly, locale, ov),
        readOnly: hostEnforcedReadOnly,
        launch: launch ?? null,
        permissionMode: null
      })
    }
    return {
      createdBotIds,
      reusedBotIds,
      slotMembers,
      memberProfiles,
      leadBotId: leadBotId ?? slotMembers[0].botId
    }
  } catch (error) {
    await rollbackCreatedBots(runtime, createdBotIds)
    throw error
  }
}
