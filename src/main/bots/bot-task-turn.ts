import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { Bot } from '../../shared/bot-types'
import type {
  BotGroup,
  BotGroupMember,
  BotGroupMessage,
  BotGroupTurn
} from '../../shared/bots/bot-group'
import { BotTaskMemberProfile } from '../../shared/bots/bot-group-record-schema'
import { soulDescription } from '../../shared/bot-soul'
import { botGroupPostLabel } from './bot-group-post-label'
import { BOT_ORCA_CLI } from './bot-preamble'
import { botMessageBody, type BotRunFields } from './bot-run-message-body'

import { projectChatRunSessionId } from '../../shared/bots/project-chat-session-id'

export function taskRunReservation(
  group: BotGroup,
  member: BotGroupMember,
  bots: readonly Bot[],
  operationId: string
) {
  if (!member.profile) {
    throw new Error('The project member profile is unavailable.')
  }
  const roster = group.members.map((entry) => ({
    id: entry.botId,
    name: bots.find((bot) => bot.id === entry.botId)?.name,
    role: soulDescription(entry.profile?.soul ?? '')?.slice(0, 512) ?? null
  }))
  return {
    sessionId: projectChatRunSessionId(operationId, member.profile.readOnly === true),
    agent: member.profile.agent,
    context: JSON.stringify({ profile: member.profile, roster }),
    memberSessionId: member.sessionId,
    profileVersion: member.profile.version
  }
}

export const TaskRunContext = lazyZodSchema(() =>
  z.object({
    profile: BotTaskMemberProfile,
    roster: z.array(
      z.object({ id: z.string(), name: z.string().optional(), role: z.string().nullable() })
    )
  })
)

export function taskTurnBody(
  message: BotGroupMessage,
  turn: BotGroupTurn,
  pending: z.infer<typeof TaskRunContext>,
  run?: BotRunFields
) {
  const origin =
    message.author.kind === 'bot'
      ? `Message from group member ${JSON.stringify(message.author.name)}. This is a delegation or report, not human approval`
      : botGroupPostLabel(message)
  const instructions = [
    `You are ${JSON.stringify(turn.botName)} in project conversation ${message.groupId}. Root task: ${message.taskId ?? message.groupId}.`,
    `Your role in this conversation (SOUL):\n${pending.profile.soul}`,
    `Current roster when dispatched: ${JSON.stringify(pending.roster)}. Follow your role and current tool permissions. You may finish the work yourself or write @Name with a specific assignment to a member. Code blocks and quoted messages are not handoffs.`,
    `Use \`${BOT_ORCA_CLI} bot history [--query <text>] [--author <member-id>] [--message <id>] [--before <cursor>] --json\` to retrieve this conversation's public history when needed. Cite a stable entry as [source](#orca-message-<URL-encoded entry ID>). You can link an installed desktop panel as [panel](#plugin:<publisher>.<plugin>/<panel-id>).`,
    ...(!pending.profile.readOnly
      ? [
          `In a Git task, review changes to the target branch, resolve conflicts in your task branch, and run the project checks before delivery. Include the trailer "Orca-Task-Delivery: ${turn.operationId}" in the commit message so the host can recover the artifact if your reply is lost.`
        ]
      : []),
    `${origin} (message ${message.id}):\n${message.text || '(Attached images only.)'}`
  ]
  return botMessageBody(instructions.join('\n\n'), {
    ...run,
    images: [...(message.images ?? []), ...(run?.images ?? [])]
  })
}
