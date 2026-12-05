import { refreshBotHostGroups } from './bot-group-list'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { callBotGroupRpc } from './bot-group-rpc'

export type ProjectChatTarget = { id: string; name: string; hostId: ExecutionHostId }

export function createProjectChat(
  project: ProjectChatTarget,
  kind: 'task' | 'direct',
  clientMutationId: string,
  members: { name: string; botIds: string[] } & Record<string, unknown>
): Promise<{ group: BotGroup }> {
  return callBotGroupRpc(project, 'bots.groups.create', {
    ...members,
    ...(kind === 'direct' &&
      (!Array.isArray(members.memberProfiles) || members.memberProfiles.length === 0) && {
        reuseDirect: true
      }),
    clientMutationId,
    projectId: project.id,
    projectHostId: 'local',
    conversationKind: kind
  })
}

export async function adoptProjectChat(
  project: ProjectChatTarget,
  group: BotGroup
): Promise<BotGroup> {
  const { group: adopted } = await callBotGroupRpc<{ group: BotGroup }>(
    group,
    'bots.groups.adoptProject',
    {
      groupId: group.id,
      revision: group.revision,
      projectId: project.id,
      projectHostId: 'local'
    }
  )
  await refreshBotHostGroups(group.hostId)
  return adopted
}
