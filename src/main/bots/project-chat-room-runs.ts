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
    return [
      {
        botId: turn.botId,
        botName: turn.botName,
        assignment: post.text.slice(0, 240),
        state: run.state,
        agent: turn.agent,
        operationId: turn.operationId,
        sessionId: turn.sessionId,
        memberSessionId: turn.memberSessionId
      }
    ]
  })
}
