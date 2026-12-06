import type { BotGroup } from '../../shared/bots/bot-group'
import type { ProjectChatRun } from '../../shared/bots/bot-group-transcript'
import { openProjectTaskRuns } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import type { BotGroupRuntime } from './bot-group-runtime'

export function readProjectRoomRuns(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined
): ProjectChatRun[] {
  const members = new Map(group.members.map((member) => [member.botId, member.sessionId]))
  return openProjectTaskRuns(groups.runtime.getOrchestrationDb(), group.id).flatMap((run) => {
    const post = groups.store.operationMessage(run.operationId)
    if (!post || post.groupId !== group.id || post.threadId !== threadId) {
      return []
    }
    const turn = post.turns.find((t) => t.operationId === run.operationId)
    if (
      !turn ||
      turn.revoked ||
      turn.sessionId !== run.sessionId ||
      !turn.memberSessionId ||
      members.get(turn.botId) !== turn.memberSessionId
    ) {
      return []
    }
    const root =
      post.rootRequestId && post.rootRequestId !== post.id
        ? groups.store.message(post.rootRequestId)
        : post
    const source = root?.groupId === group.id && root.threadId === threadId ? root : post
    const mention = post.mentioned ? post.text.lastIndexOf(`@${turn.botName}`) : -1
    const assignment = mention >= 0 ? post.text.slice(mention).split('\n')[0] : post.text
    return [
      {
        botId: turn.botId,
        botName: turn.botName,
        assignment: assignment.slice(0, 240),
        source: {
          id: source.id,
          text: source.text.slice(0, 240),
          at: source.createdAt,
          author: source.author.kind === 'bot' ? source.author.name : null
        },
        post: {
          id: post.id,
          at: post.createdAt,
          from: post.author.kind === 'bot' ? post.author.name : null
        },
        state: run.state,
        agent: turn.agent,
        operationId: turn.operationId,
        sessionId: turn.sessionId,
        memberSessionId: turn.memberSessionId
      }
    ]
  })
}
