import { activeProjectWorkerIds } from '../runtime/orchestration/db/bot-groups/project-task-worker-stops'
import { botGroupPostedReply } from '../../shared/bots/bot-group-room-order'
import type { BotGroupReplyRefresh } from '../../shared/bots/bot-group-command-schemas'
import { openProjectTaskRuns } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import type {
  BotGroupTranscript,
  BotGroupActiveSession
} from '../../shared/bots/bot-group-transcript'
import { settleDeadGroupMailTurns } from './bot-group-dead-mail-turns'
import { collectRemoteAnswers, presentPageAnswers } from './bot-group-remote-answers'
import type { BotGroupRuntime } from './bot-group-runtime'

function activeProjectSessions(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined
): BotGroupActiveSession[] {
  const members = new Map(group.members.map((member) => [member.botId, member.sessionId]))
  return openProjectTaskRuns(groups.runtime.getOrchestrationDb(), group.id).flatMap((run) => {
    if (run.state === 'pending') {
      return []
    }
    const post = groups.store.operationMessage(run.operationId)
    if (!post || post.groupId !== group.id || post.threadId !== threadId) {
      return []
    }
    const turn = post.turns.find((t) => t.operationId === run.operationId)
    if (
      !turn ||
      turn.revoked ||
      turn.error !== undefined ||
      turn.sessionId !== run.sessionId ||
      !turn.memberSessionId ||
      members.get(turn.botId) !== turn.memberSessionId
    ) {
      return []
    }
    return [
      {
        botId: turn.botId,
        agent: turn.agent,
        operationId: turn.operationId,
        sessionId: turn.sessionId,
        memberSessionId: turn.memberSessionId
      }
    ]
  })
}

export function publicGroupPost(message: BotGroupMessage): BotGroupMessage {
  return { ...message, turns: message.turns.map(({ reply: _reply, ...turn }) => turn) }
}

/** One room's latest page; its `group` carries that room's member sessions. */
export function readBotGroup(
  groups: BotGroupRuntime,
  groupId: string,
  beforeSequence?: number,
  threadId?: string,
  replyRefresh?: BotGroupReplyRefresh
): BotGroupTranscript {
  const group = groups.store.room(groupId, threadId)
  const messages = collectRemoteAnswers(
    groups,
    groups.store.roomMessages(groupId, threadId, 40, beforeSequence)
  )
  settleDeadGroupMailTurns(groups, messages)
  const first = messages[0]?.sequence
  const { wakes, replyCursor } =
    first === undefined
      ? { wakes: [], replyCursor: undefined }
      : groups.store.roomReplyWakes(
          groupId,
          threadId,
          first,
          beforeSequence,
          replyRefresh && { ...replyRefresh, readPage: replyRefresh.revision !== group.revision }
        )
  const presented = presentPageAnswers([...wakes, ...messages])
  const replies = presented.slice(0, wakes.length).flatMap((wake) => {
    const posted = botGroupPostedReply(wake)
    if (!posted) {
      return []
    }
    const { reply: _reply, ...turn } = posted.turn
    return [{ order: posted.order, turn }]
  })
  return {
    group,
    ...(group.projectId && beforeSequence === undefined
      ? {
          activeSessions: activeProjectSessions(groups, group, threadId),
          activeWorkerCount: activeProjectWorkerIds(
            groups.runtime.getOrchestrationDb(),
            group.id,
            threadId
          ).length
        }
      : {}),
    // Saved replies feed later posts' context only; the room renders each turn from its chat.
    messages: presented.slice(wakes.length).map(publicGroupPost),
    ...(replies.length > 0 ? { replies } : {}),
    ...(replyCursor !== undefined ? { replyCursor } : {}),
    hasEarlier:
      first !== undefined && groups.store.roomMessages(groupId, threadId, 1, first).length > 0
  }
}
