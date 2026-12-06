import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { openChatProjectWorkbench } from '@/lib/project-chat-workspace'
import {
  includeConversationWorkspace,
  rememberConversationWorkspace,
  useActiveConversationWorkspace
} from '@/lib/conversation-workspace-origin'
import { selectedChatProjectKey } from '@/lib/project-chat-selection'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import {
  folderWorkspaceKey,
  getActiveSidebarWorkspaceId
} from '../../../../shared/workspace/identity/workspace-scope'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botErrorText } from '@/components/bots/bot-presentation'
import type { ConversationInspectorPage } from './conversation-inspector-context'
import type { RoomNavigation } from './ConversationTabs'

export function useConversationNavigation(
  project: ReturnType<typeof useProjectChatDirectory>['project'],
  rooms: readonly BotGroup[],
  shown: BotGroup | null | undefined,
  entity: string | undefined
) {
  const epoch = useRef(0)
  const origin = useActiveConversationWorkspace()
  const view = useAppStore((s) => s.activeView)
  const inMessages = view === 'messages'
  const room = origin ? rooms.find((r) => r.id === origin.groupId) : shown
  const roomId = origin?.roomId ?? entity
  const [selection, setSelection] = useState<{
    scope: string
    page: ConversationInspectorPage | null
  } | null>(null)
  const scope = JSON.stringify([project?.key, room?.id, roomId])
  useEffect(
    () => () => {
      epoch.current++
    },
    [scope]
  )
  const workspace = room?.taskWorkspace?.workspaceId ?? project?.workspaceId
  const home = room?.folderWorkspaceId
  const groupId = room?.id
  useEffect(() => {
    if (inMessages && project && groupId && roomId && workspace && home) {
      rememberConversationWorkspace({
        projectKey: project.key,
        groupId,
        roomId,
        hostId: project.hostId,
        workspace,
        home: folderWorkspaceKey(home)
      })
    } else if (view !== 'settings' && !origin && (!inMessages || !groupId)) {
      rememberConversationWorkspace(null)
    }
  }, [project, groupId, roomId, workspace, home, inMessages, view, origin])
  const navigation: RoomNavigation | null =
    room && project && roomId
      ? {
          workspace: Boolean(origin),
          panel: selection?.scope === scope ? selection.page : null,
          inspect: (page) => {
            epoch.current++
            setSelection({ scope, page })
            if (origin) {
              void openBotGroup(room, roomId).catch((e: unknown) => toast.error(botErrorText(e)))
            }
          },
          includeWorkspace: (id) => {
            includeConversationWorkspace(project.key, roomId, id)
          },
          openWorkspace: (tool) => {
            if (origin) {
              return
            }
            const ticket = ++epoch.current
            const current = () =>
              ticket === epoch.current &&
              selectedChatProjectKey() === project.key &&
              useAppStore.getState().activeView === 'messages' &&
              (useAppStore.getState().activeWorkspaceKey ??
                useAppStore.getState().activeWorktreeId) ===
                folderWorkspaceKey(room.folderWorkspaceId)
            void openChatProjectWorkbench(project, room, current)
              .then(async () => {
                const s = useAppStore.getState()
                const id = getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
                if (
                  !tool ||
                  ticket !== epoch.current ||
                  !id ||
                  selectedChatProjectKey() !== project.key ||
                  id !== workspace ||
                  (s.activeWorkspaceExecutionHostId ?? 'local') !== project.hostId ||
                  s.activeView !== 'terminal'
                ) {
                  return
                }
                if (tool === 'explorer') {
                  s.setRightSidebarTab('explorer')
                  s.setRightSidebarOpen(true)
                } else {
                  s.setRightSidebarOpen(false)
                  const target = s.activeGroupIdByWorktree[id] ?? s.ensureWorktreeRootGroup(id)
                  await s.openNewTerminalTabInActiveWorkspace(target)
                }
              })
              .catch((e: unknown) => toast.error(botErrorText(e)))
          }
        }
      : null
  return { navigation, origin, room, roomId }
}
