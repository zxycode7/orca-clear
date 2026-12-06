import { pauseRoomAgendas } from './project-agenda-runtime'
import { closeStructuredAgentSessionChild } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import {
  settleProjectTaskRun,
  markProjectTaskRunUnverified
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { randomUUID } from 'node:crypto'
import {
  botGroupRoomMembers,
  indexBotGroupJournal,
  type BotGroup,
  type BotGroupMember
} from '../../shared/bots/bot-group'
import type { BotTaskMemberProfile } from '../../shared/bots/bot-group-record-schema'
import type { Bot } from '../../shared/bot-types'
import { requireStructuredHost, startBotSession } from './bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'
import { publishMembershipRevocation } from './bot-group-membership-revocation'
import { closeMemberChat } from './bot-mail-chat'
import {
  BOT_TASK_RUN_PREFIX,
  READ_ONLY_MEMBER_PREFIX,
  projectChatRunOperation
} from '../../shared/bots/project-chat-session-id'

/** Saves `next` as the following revision; members it dropped keep their turns frozen as
 *  they stood, and their sessions close. A default that left falls back to mentions only. */
export async function retireMembers(groups: BotGroupRuntime, next: BotGroup): Promise<BotGroup> {
  const previous = groups.store.get(next.id)
  const { replyMode } = next
  const group: BotGroup = {
    ...withFormerSessions(previous, next),
    revision: previous.revision + 1,
    replyMode:
      replyMode.kind === 'bot' && !next.members.some((member) => member.botId === replyMode.botId)
        ? { kind: 'mentions' }
        : replyMode
  }
  const kept = new Set(
    botGroupRoomMembers(group)
      .flat()
      .map((member) => member.sessionId)
  )
  const leaving = botGroupRoomMembers(previous)
    .flat()
    .filter((old) => !kept.has(old.sessionId))
  const saveRoster = () => {
    groups.store.put(group)
    if (group.projectId && (group.archived || leaving.length)) {
      for (const threadId of [undefined, ...(group.threads ?? []).map((thread) => thread.id)]) {
        pauseRoomAgendas(
          groups,
          group.id,
          threadId,
          (who) => !!group.archived || !kept.has(who.session)
        )
      }
    }
  }
  if (leaving.length === 0) {
    groups.store.transaction(saveRoster)
    groups.changed()
    return group
  }
  const host = await requireStructuredHost(groups.runtime)
  const frozen = new Map<string, ReturnType<typeof indexBotGroupJournal>>()
  const messages = groups.store.messages(group.id, Number.MAX_SAFE_INTEGER)
  const retiredSessions = new Map(leaving.map((member) => [member.sessionId, member]))
  const leavingKeys = new Map(retiredSessions)
  const bySession = new Map<string, string[]>()
  for (const message of messages) {
    for (const turn of message.turns) {
      const member = leavingKeys.get(turn.memberSessionId ?? turn.sessionId)
      if (!member) {
        continue
      }
      retiredSessions.set(turn.sessionId, { ...member, sessionId: turn.sessionId })
      const ids = bySession.get(turn.sessionId) ?? []
      ids.push(turn.operationId)
      bySession.set(turn.sessionId, ids)
    }
  }
  for (const [sessionId, operationIds] of bySession) {
    if (sessionId.startsWith(BOT_TASK_RUN_PREFIX) && !host.deps.store.getConversation(sessionId)) {
      frozen.set(sessionId, () => [])
      continue
    }
    const { snapshot } = await (
      await host.journalReads(sessionId)
    ).operationWindow({ operationIds })
    frozen.set(sessionId, indexBotGroupJournal(snapshot))
  }
  groups.store.transaction(() => {
    saveRoster()
    for (const message of groups.store.messages(group.id, Number.MAX_SAFE_INTEGER)) {
      const retired = message.turns.filter((turn) => frozen.has(turn.sessionId))
      if (retired.length === 0) {
        continue
      }
      // A retired turn is owed nothing more, so its pending send goes with it.
      groups.store.delivered(retired.map((turn) => turn.operationId))
      groups.store.update({
        ...message,
        turns: message.turns.map((turn) => {
          const read = frozen.get(turn.sessionId)
          return read
            ? {
                ...turn,
                revoked: true,
                frozenItems: read(turn.operationId, turn.workerDispatchIds)
              }
            : turn
        })
      })
    }
  })
  const retired = [...retiredSessions.values()]
  publishMembershipRevocation(retired)
  await closeSessions(groups, retired)
  if (group.projectId) {
    const { resumeNextProjectTaskRun } = await import('./bot-group-delivery')
    resumeNextProjectTaskRun(groups, group.id)
  }
  groups.changed()
  return group
}

/** Each room remembers the sessions that left it, so its Session History rows still open it. */
function withFormerSessions(previous: BotGroup, next: BotGroup): BotGroup {
  type Room = Pick<BotGroup, 'members' | 'formerSessionIds'>
  const remember = <T extends Room>(room: T, before: Room | undefined): T => {
    const left = (before?.members ?? [])
      .map((member) => member.sessionId)
      .filter((sessionId) => !room.members.some((member) => member.sessionId === sessionId))
    return left.length === 0
      ? room
      : { ...room, formerSessionIds: [...(room.formerSessionIds ?? []), ...left] }
  }
  return {
    ...remember(next, previous),
    ...(next.threads && {
      threads: next.threads.map((thread) =>
        remember(
          thread,
          previous.threads?.find((entry) => entry.id === thread.id)
        )
      )
    })
  }
}

/** One background native session per bot; if any fails to start, the others close. */
export async function startMembers(
  groups: BotGroupRuntime,
  bots: readonly Bot[],
  profiles?: ReadonlyMap<string, BotTaskMemberProfile>,
  workspaceId?: string
): Promise<BotGroupMember[]> {
  const started = await Promise.allSettled(
    bots.map(async (template) => {
      const profile = profiles?.get(template.id)
      const bot = profile
        ? {
            ...template,
            agent: profile.agent,
            launch: profile.launch,
            permissionMode: profile.permissionMode
          }
        : template
      return {
        botId: bot.id,
        ...(profile && { profile }),
        sessionId: await startBotSession(groups.runtime, bot, {
          sessionId: `${profile?.readOnly ? READ_ONLY_MEMBER_PREFIX : 'bot-group-member-'}${randomUUID()}`,
          workspaceId,
          background: true
        })
      }
    })
  )
  const members = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = started.find((result) => result.status === 'rejected')
  if (failed) {
    await closeSessions(groups, members)
    throw failed.reason
  }
  return members
}

export async function closeSessions(
  groups: BotGroupRuntime,
  sessions: readonly BotGroupMember[]
): Promise<void> {
  // Settled, so one session that will not close never leaves the others open.
  await Promise.allSettled(
    sessions.map(async (member) => {
      if (!member.profile) {
        return closeMemberChat(groups.runtime, member)
      }
      const host = await requireStructuredHost(groups.runtime)
      const op = projectChatRunOperation(member.sessionId)
      const db = groups.runtime.getOrchestrationDb()
      if (op && !host.deps.store.getConversation(member.sessionId)) {
        db.db
          .prepare("DELETE FROM project_task_runs WHERE operation_id=? AND state='pending'")
          .run(op)
        markProjectTaskRunUnverified(db, op)
        return
      }
      const result = await closeStructuredAgentSessionChild(member.sessionId, {
        runtime: groups.runtime
      })
      if (op) {
        if (result.stopped) {
          settleProjectTaskRun(db, op)
        } else {
          markProjectTaskRunUnverified(db, op)
        }
      }
    })
  )
}
