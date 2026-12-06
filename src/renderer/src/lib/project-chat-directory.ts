import { isFolderRepo } from '../../../shared/repository/repo-kind'
import { getRepoMainWorktreeId } from '../../../shared/worktree/id'
import { formatRuntimePathForDisplay } from '../../../shared/file-access/cross-platform-path'
import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { projectChatKey, useSelectedChatProject } from './project-chat-selection'
import type { BotGroup } from '../../../shared/bots/bot-group'
import { useRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/use-runtime-environment-capability'
import {
  getRepoExecutionHostId,
  parseRoutableExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY } from '../../../shared/bot-runtime-capabilities'

export function useProjectChatDirectory(groups: readonly BotGroup[]) {
  const repos = useAppStore((s) => s.repos)
  const picked = useSelectedChatProject()
  const projects = useMemo(
    () =>
      repos.map((repo) => {
        const hostId = getRepoExecutionHostId(repo)
        return {
          id: repo.id,
          workspaceId: getRepoMainWorktreeId(repo),
          hasGit: !isFolderRepo(repo),
          hostId,
          name: repo.displayName,
          icon: repo.repoIcon,
          color: repo.badgeColor,
          path: formatRuntimePathForDisplay(repo.path),
          key: projectChatKey(hostId, repo.id)
        }
      }),
    [repos]
  )
  const project = projects.find((p) => p.key === picked)
  const host = project && parseRoutableExecutionHostId(project.hostId)
  const remoteSupport = useRuntimeEnvironmentCapability(
    host?.kind === 'runtime' ? host.environmentId : null,
    BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY
  )
  const supported = host?.kind === 'local' || (host?.kind === 'runtime' && remoteSupport)
  const rooms = useMemo(
    () =>
      groups
        .filter((g) => project && g.projectId === project.id && g.hostId === project.hostId)
        .toSorted((a, b) => (b.latest?.at ?? b.createdAt) - (a.latest?.at ?? a.createdAt)),
    [groups, project]
  )
  return { projects, project, rooms, supported }
}
