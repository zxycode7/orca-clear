import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { BotGroup } from '../../shared/bots/bot-group'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { requireGroupBots } from './bot-group-membership'
import { assertLegacyGroupReadyForAdoption } from '../runtime/orchestration/db/bot-groups/project-chat-writer-fence'
import { assertTaskRoster, taskMemberProfiles } from './bot-task-members'
import { resolveTaskProjectHost } from './bot-task-workspace'
import type { BotGroupRuntime } from './bot-group-runtime'

export async function adoptGroupProject(
  groups: BotGroupRuntime,
  input: { groupId: string; revision: number; projectId: string; projectHostId?: string }
): Promise<BotGroup> {
  return runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const group = groups.store.get(input.groupId)
    if (group.projectId) {
      if (
        group.projectId === input.projectId &&
        (!input.projectHostId || group.projectHostId === input.projectHostId)
      ) {
        return group
      }
      throw new Error('This chat already belongs to another project.')
    }
    if (group.revision !== input.revision) {
      throw new BotFailureError('groupChanged')
    }
    const ids = group.members.map((member) => member.botId)
    assertLegacyGroupReadyForAdoption(groups.runtime.getOrchestrationDb(), group.id)
    assertTaskRoster('task', ids, group.remoteMembers?.length ?? 0)
    const bots = requireGroupBots(groups, ids)
    const profiles = await taskMemberProfiles(groups, bots, undefined)
    const projectHostId = await resolveTaskProjectHost(
      groups.runtime,
      input.projectId,
      input.projectHostId
    )
    const withProfile = (member: BotGroup['members'][number]) => ({
      ...member,
      profile: profiles.get(member.botId)
    })
    const adopted: BotGroup = {
      ...group,
      projectId: input.projectId,
      projectHostId,
      conversationKind: 'task',
      adoptedProjectVersion: 1,
      replyMode: group.replyMode.kind === 'all' ? { kind: 'mentions' } : group.replyMode,
      revision: group.revision + 1,
      members: group.members.map(withProfile),
      ...(group.threads && {
        threads: group.threads.map((thread) => ({
          ...thread,
          members: thread.members.map(withProfile)
        }))
      })
    }
    groups.store.transaction(() => {
      if (groups.store.get(group.id).revision !== group.revision) {
        throw new BotFailureError('groupChanged')
      }
      assertLegacyGroupReadyForAdoption(groups.runtime.getOrchestrationDb(), group.id)
      groups.store.put(adopted)
    })
    groups.changed(group.id)
    return adopted
  })
}
