import { getResolvedFolderWorkspacePathStatus } from '../project-groups/folder-workspace-path-status'
import { hostQualifiedRepoSelector } from '../runtime/workspaces/catalog/runtime-repo-selector'
import {
  getRepoExecutionHostId,
  normalizeExecutionHostId
} from '../../shared/execution-host/execution-host'
import type { BotGroup } from '../../shared/bots/bot-group'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export function taskProjectSelector(projectId: string, projectHostId?: string) {
  const host = projectHostId === undefined ? undefined : normalizeExecutionHostId(projectHostId)
  if (host === null) {
    throw new Error('Invalid task project host.')
  }
  return hostQualifiedRepoSelector(`id:${projectId}`, host)
}

export async function registeredChatProject(
  runtime: OrcaRuntimeService,
  projectId: string,
  hostId?: string
) {
  const repo = await runtime.showRepo(taskProjectSelector(projectId, hostId ?? 'local'))
  const location = await getResolvedFolderWorkspacePathStatus(
    { folderPath: repo.path },
    getRepoExecutionHostId(repo)
  )
  if (!location.exists) {
    throw new Error('The selected project folder is unavailable on its host.')
  }
  return repo
}

export async function resolveTaskProjectHost(
  runtime: OrcaRuntimeService,
  projectId: string,
  projectHostId?: string
) {
  return getRepoExecutionHostId(await registeredChatProject(runtime, projectId, projectHostId))
}

export async function readChatProject(runtime: OrcaRuntimeService, group: BotGroup) {
  if (!group.projectId) {
    throw new Error('Choose a project for this conversation before sending a message.')
  }
  const repo = await registeredChatProject(runtime, group.projectId, group.projectHostId)
  const bound = group.taskWorkspace
  if (
    bound &&
    (bound.repoId !== repo.id ||
      bound.hostId !== getRepoExecutionHostId(repo) ||
      (bound.kind === 'folder' && bound.sourcePath !== repo.path))
  ) {
    throw new Error('The conversation workspace no longer belongs to its selected project.')
  }
  return repo
}
