import type { z } from 'zod'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupCreate } from '../../shared/bots/bot-group'
import { lookAroundSupported } from '../../shared/bots/bot-look-around'
import { BotTaskMemberProfile } from '../../shared/bots/bot-group-record-schema'
import { sameBotAgentSetup } from '../../shared/bots/bot-agent-setup'
import { newChatPermissionMode } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type { BotGroupRuntime } from './bot-group-runtime'

type ProfileChanges = z.infer<typeof BotGroupCreate>['memberProfiles']

export async function taskMemberProfiles(
  groups: BotGroupRuntime,
  bots: readonly Bot[],
  changes: ProfileChanges,
  previous?: BotGroup
): Promise<Map<string, BotTaskMemberProfile>> {
  const edits = new Map(changes?.map((edit) => [edit.botId, edit]))
  if (
    edits.size !== (changes?.length ?? 0) ||
    [...edits.keys()].some((id) => !bots.some((bot) => bot.id === id))
  ) {
    throw new Error('Each member profile must name one distinct member of this chat.')
  }
  const result = new Map<string, BotTaskMemberProfile>()
  for (const bot of bots) {
    const prior = previous?.members.find((member) => member.botId === bot.id)?.profile
    const edit = edits.get(bot.id)
    if (prior && !edit) {
      result.set(bot.id, prior)
      continue
    }
    const defaults = prior ?? bot
    const agent = edit?.agent ?? defaults.agent
    const launch =
      edit?.launch === undefined
        ? agent === defaults.agent
          ? defaults.launch
          : undefined
        : (edit.launch ?? undefined)
    const permissionMode =
      edit?.permissionMode === undefined
        ? defaults.permissionMode
        : (edit.permissionMode ?? undefined)
    if (permissionMode && newChatPermissionMode(agent, permissionMode) !== permissionMode) {
      throw new Error(`This agent cannot enforce the selected permission mode: ${agent}.`)
    }
    const readOnly = edit?.readOnly ?? prior?.readOnly ?? false
    if (readOnly && !lookAroundSupported(agent)) {
      throw new Error(`This provider does not support host-enforced read-only tools: ${agent}.`)
    }
    const soul = edit?.soul ?? prior?.soul ?? (await groups.runtime.bots.readSoul(bot)) ?? ''
    const profile = BotTaskMemberProfile.parse({
      soul,
      ...(readOnly && { readOnly }),
      agent,
      launch,
      permissionMode,
      version: (prior?.version ?? 0) + 1
    })
    result.set(
      bot.id,
      prior &&
        prior.soul === soul &&
        !!prior.readOnly === readOnly &&
        prior.permissionMode === permissionMode &&
        sameBotAgentSetup(prior, profile)
        ? prior
        : profile
    )
  }
  return result
}

export function assertTaskRoster(
  kind: 'task' | 'direct',
  ids: readonly string[],
  remoteCount: number
): void {
  // Remote-member mail currently targets the bot's existing Home Chat.
  if (remoteCount) {
    throw new Error('Choose bots on the execution host that owns this project.')
  }
  if (kind === 'direct' && ids.length !== 1) {
    throw new Error('A direct chat has exactly one bot.')
  }
}
