import { retireMembers, startMembers, closeSessions } from './bot-group-member-sessions'
import { assertTaskRoster, taskMemberProfiles } from './bot-task-members'
import { resolveTaskProjectHost, readChatProject } from './bot-chat-project'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { createIdempotentGroup } from './bot-group-create-receipt'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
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
  const projectId = input.projectId
  if (!projectId) {
    throw new Error('Select a project folder before starting a chat.')
  }
  const create = () =>
    createIdempotentGroup(groups, input, (id) =>
      createGroupWithId(groups, { ...input, projectId }, id)
    )
  if (!input.reuseDirect) {
    return create()
  }
  const [botId] = input.botIds
  if (
    input.conversationKind !== 'direct' ||
    input.botIds.length !== 1 ||
    input.memberProfiles?.length ||
    input.remoteBots?.length
  ) {
    throw new Error('Opening a contact requires a single project member with its saved settings.')
  }
  const hostId = await resolveTaskProjectHost(
    groups.runtime,
    projectId,
    input.projectHostId ?? 'local'
  )
  const key = JSON.stringify(['direct-room', hostId, projectId, botId])
  return runKeyedSerializedOperation(groups.queues, key, async () => {
    const existing = groups.store
      .listing()
      .filter(
        (g) =>
          !g.archived &&
          g.projectId === projectId &&
          (g.projectHostId ?? 'local') === hostId &&
          g.conversationKind === 'direct' &&
          g.members.length === 1 &&
          g.members[0].botId === botId
      )
      .toSorted((a, b) => (b.latest?.at ?? b.createdAt) - (a.latest?.at ?? a.createdAt))[0]
    return existing ? groups.store.get(existing.id) : create()
  })
}

async function createGroupWithId(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupCreate> & { projectId: string },
  id: string
): Promise<BotGroup> {
  const projectHostId = await resolveTaskProjectHost(
    groups.runtime,
    input.projectId,
    input.projectHostId ?? 'local'
  )
  const bots = requireGroupBots(groups, input.botIds)
  const kind = input.conversationKind ?? 'task'
  assertTaskRoster(kind, input.botIds, input.remoteBots?.length ?? 0)
  const replyMode = input.replyMode ?? { kind: 'bot' as const, botId: bots[0].id }
  if (replyMode.kind === 'bot' && !input.botIds.includes(replyMode.botId)) {
    throw new BotFailureError('groupReplierGone')
  }
  if (replyMode.kind === 'all') {
    throw new Error('Select a main agent or mentions-only replies for a project chat.')
  }
  if (kind === 'direct' && replyMode.kind !== 'bot') {
    throw new Error('A direct chat replies through its single member.')
  }
  const profiles = await taskMemberProfiles(groups, bots, input.memberProfiles)
  const remoteMembers = await remote.resolveNewGroupRemoteMembers(groups, bots, input)
  let members: BotGroupMember[] = []
  let home: Awaited<ReturnType<typeof groups.runtime.bots.createGroupHome>> | null = null
  try {
    home = await groups.runtime.bots.createGroupHome(input.name, bots[0].agent)
    members = await startMembers(groups, bots, profiles, folderWorkspaceKey(home.folderWorkspaceId))
    const group: BotGroup = {
      id,
      projectId: input.projectId,
      projectHostId,
      conversationKind: kind,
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

export async function createBotGroupThread(
  groups: BotGroupRuntime,
  groupId: string
): Promise<{ group: BotGroup; threadId: string }> {
  const group = groups.store.get(groupId)
  await readChatProject(groups.runtime, group)
  throw new Error('Start a new project chat for a separate problem.')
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
