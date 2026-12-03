import { retireMembers, startMembers, closeSessions } from './bot-group-member-sessions'
import { assertTaskRoster, taskMemberProfiles } from './bot-task-members'
import { resolveTaskProjectHost } from './bot-task-workspace'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { createIdempotentGroup } from './bot-group-create-receipt'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupCreate,
  type BotGroupMember,
  type BotGroupUpdate
} from '../../shared/bots/bot-group'
import type { Bot } from '../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { BotGroupRuntime } from './bot-group-runtime'
import * as remote from './bot-group-remote'
import { publishMembershipRevocation } from './bot-group-membership-revocation'

/** The bots behind these ids, refusing duplicates and bots this host cannot run in a room. */
export function requireGroupBots(groups: BotGroupRuntime, ids: readonly string[]): Bot[] {
  groups.runtime.bots.assertEnabled()
  if (new Set(ids).size !== ids.length) {
    throw new BotFailureError('groupBotTwice')
  }
  return ids.map((id) => {
    const bot = groups.runtime.bots.list().find((bot) => bot.id === id)
    if (!bot) {
      throw new BotFailureError('groupBotGone')
    }
    if (bot.hostId !== 'local') {
      throw new BotFailureError('groupLocalOnly')
    }
    return bot
  })
}

export async function createBotGroup(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupCreate>
): Promise<BotGroup> {
  return createIdempotentGroup(groups, input, (id) => createGroupWithId(groups, input, id))
}

async function createGroupWithId(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupCreate>,
  id: string
): Promise<BotGroup> {
  const bots = requireGroupBots(groups, input.botIds)
  const kind = input.projectId ? (input.conversationKind ?? 'task') : undefined
  if (!kind && (input.conversationKind || input.projectHostId || input.memberProfiles)) {
    throw new Error('Select a project for this chat.')
  }
  if (kind) {
    assertTaskRoster(kind, input.botIds, input.remoteBots?.length ?? 0)
  }
  const replyMode = input.replyMode ?? { kind: 'bot' as const, botId: bots[0].id }
  if (replyMode.kind === 'bot' && !input.botIds.includes(replyMode.botId)) {
    throw new BotFailureError('groupReplierGone')
  }
  if (kind && replyMode.kind === 'all') {
    throw new Error('Select a main agent or mentions-only replies for a project chat.')
  }
  if (kind === 'direct' && replyMode.kind !== 'bot') {
    throw new Error('A direct chat replies through its single member.')
  }
  const profiles = kind ? await taskMemberProfiles(groups, bots, input.memberProfiles) : undefined
  const remoteMembers = await remote.resolveNewGroupRemoteMembers(groups, bots, input)
  let members: BotGroupMember[] = []
  let home: Awaited<ReturnType<typeof groups.runtime.bots.createGroupHome>> | null = null
  try {
    const projectHostId = input.projectId
      ? await resolveTaskProjectHost(groups.runtime, input.projectId, input.projectHostId)
      : undefined
    home = await groups.runtime.bots.createGroupHome(input.name, bots[0].agent)
    members = await startMembers(
      groups,
      bots,
      profiles,
      kind ? folderWorkspaceKey(home.folderWorkspaceId) : undefined
    )
    const group: BotGroup = {
      id,
      ...(kind && {
        projectId: input.projectId,
        projectHostId,
        conversationKind: kind
      }),
      name: input.name,
      hostId: 'local',
      revision: 1,
      ...home,
      members,
      ...(remoteMembers.length > 0 ? { remoteMembers } : {}),
      replyMode,
      createdAt: Date.now()
    }
    groups.store.put(group)
    groups.trackHomeFolderId?.(group.folderWorkspaceId)
    groups.changed()
    return group
  } catch (error) {
    await closeSessions(groups, members)
    if (home) {
      await groups.runtime.deleteFolderWorkspace(home.folderWorkspaceId)
    }
    throw error
  }
}

export async function updateBotGroup(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupUpdate>
): Promise<BotGroup> {
  const computers = await remote.checkRemoteComputers(groups, input)
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const previous = groups.store.get(input.groupId)
    if (previous.revision !== input.revision) {
      throw new BotFailureError('groupChanged')
    }
    const botIds = input.botIds ?? previous.members.map(({ botId }) => botId)
    const bots = requireGroupBots(groups, botIds)
    const remoteMembers = remote.resolveRemoteMembers(groups, bots, input, previous, computers)
    if (!previous.projectId && (input.memberProfiles || input.archived !== undefined)) {
      throw new Error('This setting applies to project chats.')
    }
    if (previous.conversationKind) {
      assertTaskRoster(previous.conversationKind, botIds, remoteMembers.length)
    }
    const profiles = previous.projectId
      ? await taskMemberProfiles(groups, bots, input.memberProfiles, previous)
      : undefined
    const joiningBots = bots.filter((bot) => {
      const member = previous.members.find((entry) => entry.botId === bot.id)
      // A permission edit retires the old provider sessions and their membership-scoped grants.
      return (
        !member ||
        (profiles &&
          (member.profile?.permissionMode !== profiles.get(bot.id)?.permissionMode ||
            !!member.profile?.readOnly !== !!profiles.get(bot.id)?.readOnly))
      )
    })
    // A bot that joins gets a session in every room, as each room's members do.
    const joining: BotGroupMember[][] = []
    try {
      if (joiningBots.length > 0) {
        for (const _room of botGroupRoomMembers(previous)) {
          joining.push(
            await startMembers(
              groups,
              joiningBots,
              profiles,
              previous.projectId ? folderWorkspaceKey(previous.folderWorkspaceId) : undefined
            )
          )
        }
      }
      const roster = (room: readonly BotGroupMember[], fresh: readonly BotGroupMember[]) =>
        bots.flatMap(
          (bot) =>
            fresh.find((member) => member.botId === bot.id) ??
            room.find((member) => member.botId === bot.id) ??
            []
        )
      const replyMode = input.replyMode ?? previous.replyMode
      if (previous.projectId && replyMode.kind === 'all') {
        throw new Error('Select a main agent or mentions-only replies for a project chat.')
      }
      if (
        previous.conversationKind === 'direct' &&
        (replyMode.kind !== 'bot' || botIds[0] !== previous.members[0]?.botId)
      ) {
        throw new Error('A direct chat keeps its original recipient.')
      }
      if (
        replyMode.kind === 'bot' &&
        input.replyMode &&
        !bots.some((bot) => bot.id === replyMode.botId)
      ) {
        // A remote member answers when mentioned or in "all"; the default stays on this computer.
        throw new BotFailureError('groupReplierGone')
      }
      return await retireMembers(groups, {
        ...previous,
        name: input.name ?? previous.name,
        ...(input.archived !== undefined && { archived: input.archived }),
        members: roster(previous.members, joining[0] ?? []).map((member) =>
          profiles ? { ...member, profile: profiles.get(member.botId) } : member
        ),
        remoteMembers: remoteMembers.length > 0 ? remoteMembers : undefined,
        ...(previous.threads && {
          threads: previous.threads.map((thread, index) => ({
            ...thread,
            members: roster(thread.members, joining[index + 1] ?? [])
          }))
        }),
        replyMode
      })
    } catch (error) {
      await closeSessions(groups, joining.flat())
      throw error
    }
  })
}

/** A deleted bot leaves every room as a membership removal would. */
export async function removeBotFromGroups(groups: BotGroupRuntime, botId: string): Promise<void> {
  const staying = (member: BotGroupMember) => member.botId !== botId
  for (const { id } of groups.store.list()) {
    await runKeyedSerializedOperation(groups.queues, id, async () => {
      const previous = groups.store.get(id)
      if (!previous.members.every(staying)) {
        await retireMembers(groups, {
          ...previous,
          members: previous.members.filter(staying),
          ...(previous.threads && {
            threads: previous.threads.map((thread) => ({
              ...thread,
              members: thread.members.filter(staying)
            }))
          })
        })
      }
    })
  }
}

/** Another room in the group: every current member on a fresh session, as a new chat starts. */
export function createBotGroupThread(
  groups: BotGroupRuntime,
  groupId: string
): Promise<{ group: BotGroup; threadId: string }> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const previous = groups.store.get(groupId)
    if (previous.projectId) {
      throw new Error('Start a new project chat for a separate problem.')
    }
    if (previous.members.length === 0) {
      throw new BotFailureError('groupEmptyBeforeThread')
    }
    const members = await startMembers(
      groups,
      requireGroupBots(
        groups,
        previous.members.map((member) => member.botId)
      )
    )
    const threadId = `bot-group-thread-${randomUUID()}`
    const group: BotGroup = {
      ...previous,
      threads: [...(previous.threads ?? []), { id: threadId, createdAt: Date.now(), members }]
    }
    try {
      groups.store.put(group)
    } catch (error) {
      await closeSessions(groups, members)
      throw error
    }
    groups.changed()
    return { group, threadId }
  })
}

/** Removes the room's rows first, so no queued turn is admitted while its sessions close. */
export function deleteBotGroup(groups: BotGroupRuntime, groupId: string): Promise<void> {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const group = groups.store.get(groupId)
    if (group.projectId) {
      throw new Error('Archive the project chat to preserve its history and workspace.')
    }
    const sessions = botGroupRoomMembers(group).flat()
    groups.store.deleteGroup(groupId)
    groups.untrackHomeFolderId?.(group.folderWorkspaceId)
    publishMembershipRevocation(sessions)
    groups.changed()
    await closeSessions(groups, sessions)
    await groups.runtime.deleteFolderWorkspace(group.folderWorkspaceId)
  })
}
