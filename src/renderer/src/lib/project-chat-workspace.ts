import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { botTarget } from './bot-hosts'
import { activateAndRevealWorkspaceWithOutcome } from './workspace/activation/worktree-activation'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import type { BotGroup } from '../../../shared/bots/bot-group'

export async function revealProjectChatWorkspace(group: BotGroup): Promise<boolean> {
  const workspace = group.taskWorkspace
  if (!workspace) {
    throw new Error(translate('projectChats.missingWorkspace', 'This workspace is unavailable.'))
  }
  const state = useAppStore.getState()
  await (workspace.kind === 'git'
    ? state.fetchWorktrees(workspace.repoId, { executionHostId: group.hostId })
    : state.fetchFolderWorkspaces({
        runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(group))
      }))
  const outcome = activateAndRevealWorkspaceWithOutcome(workspace.workspaceId, {
    executionHostId: group.hostId
  })
  if ('refused' in outcome && !outcome.refused.failureNotified) {
    throw new Error(translate('projectChats.missingWorkspace', 'This workspace is unavailable.'))
  }
  return 'opened' in outcome
}

export async function revealProjectChatPanel(
  group: BotGroup,
  tabKey: `plugin:${string}`
): Promise<void> {
  const { usePluginPanelsStore, collectActivePluginPanels } =
    await import('@/store/plugins/catalog/plugin-contribution-catalog')
  await usePluginPanelsStore.getState().fetchPlugins()
  const available = () =>
    collectActivePluginPanels(usePluginPanelsStore.getState().plugins).some(
      (panel) => panel.tabKey === tabKey
    )
  if (!available()) {
    throw new Error(translate('projectChats.panelUnavailable', 'This plugin panel is unavailable.'))
  }
  if (await revealProjectChatWorkspace(group)) {
    if (!available()) {
      throw new Error(
        translate('projectChats.panelUnavailable', 'This plugin panel is unavailable.')
      )
    }
    const state = useAppStore.getState()
    state.setRightSidebarTab(tabKey)
    state.setRightSidebarOpen(true)
  }
}
