import {
  botGroupContext,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { lookAroundSupported } from '../../shared/bots/bot-look-around'
import { projectTaskWorkspaceBusy } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { activeProjectWorkerIds } from '../runtime/orchestration/db/bot-groups/project-task-worker-stops'
import { readProjectRoomRuns } from './project-chat-room-runs'
import { taskRunReservation } from './bot-task-turn'
import { completedGroupReplies } from './bot-group-completed-replies'
import type { BotGroupRuntime } from './bot-group-runtime'
import { collectRemoteAnswers } from './bot-group-remote-answers'

/** One turn per bot in `botIds` that is a member, each with the room history its session has not
 *  seen (remote members' answers included), owed until native admission; and that history. */
export async function reserveGroupTurns(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  bots: readonly Bot[],
  botIds: readonly string[],
  /** A turn's own operation id, such as an automation run's derived message id. */
  operationIdOf: (botId: string) => string | undefined = () => undefined,
  whenBusy?: 'discuss',
  planning = false
): Promise<{
  turns: BotGroupTurn[]
  contexts: Map<string, string>
  history: BotGroupMessage[]
  completed: Awaited<ReturnType<typeof completedGroupReplies>>
}> {
  const page = group.projectId ? [] : groups.store.roomMessages(group.id, threadId, 40)
  const completed = group.projectId
    ? new Map<string, string>()
    : await completedGroupReplies(groups, page)
  // Remote answers are merged after that read, so one that arrived during it is in this context.
  const history = group.projectId ? [] : collectRemoteAnswers(groups, page)
  const contexts = new Map<string, string>()
  const db =
    whenBusy && group.projectId && group.conversationKind === 'task'
      ? groups.runtime.getOrchestrationDb()
      : undefined
  const workers = db ? activeProjectWorkerIds(db, group.id, threadId).length : 0
  const discussion =
    db && (workers || projectTaskWorkspaceBusy(db, group.id))
      ? {
          asOf: Date.now(),
          runs: readProjectRoomRuns(groups, group, threadId)
            .slice(-16)
            .map(({ botName, state, assignment, source, post }) => ({
              botName,
              state,
              assignment,
              sourceId: source?.id,
              assignmentId: post?.id,
              assignedBy: post?.from ?? undefined
            })),
          workers,
          history: (
            await groups.runtime.readProjectChatHistory({
              groupId: group.id,
              threadId,
              category: 'message'
            })
          ).entries
            .slice(0, 6)
            .toReversed()
            .map(({ id, authorName, text }) => ({ id, authorName, text }))
        }
      : undefined
  const turns = botIds.flatMap((botId) => {
    const bot = bots.find((bot) => bot.id === botId)
    const member = group.members.find((member) => member.botId === botId)
    if (!bot || !member) {
      return []
    }
    const operationId = operationIdOf(botId) ?? mintAgentSessionOperationId(Date.now())
    const taskRun = group.projectId
      ? taskRunReservation(
          group,
          member,
          bots,
          operationId,
          lookAroundSupported(member.profile?.agent ?? bot.agent) ? discussion : undefined,
          planning && lookAroundSupported(member.profile?.agent ?? bot.agent)
        )
      : undefined
    contexts.set(operationId, taskRun?.context ?? botGroupContext(history, completed, member))
    const { name: botName, avatar, avatarColor, avatarOutfit, agent } = bot
    return [
      {
        operationId,
        botId,
        botName,
        avatar,
        ...(avatarColor ? { avatarColor } : {}),
        ...(avatarOutfit ? { avatarOutfit } : {}),
        agent: taskRun?.agent ?? agent,
        sessionId: taskRun?.sessionId ?? member.sessionId,
        ...(taskRun && {
          ...(taskRun.discussion && { discussion: true as const }),
          memberSessionId: taskRun.memberSessionId,
          profileVersion: taskRun.profileVersion
        })
      }
    ]
  })
  return { turns, contexts, history, completed }
}
