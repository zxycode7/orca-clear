import { RoomNavigationContext } from './ConversationTabs'
import { SidebarModalHost } from '@/components/sidebar/SidebarModalHost'
import { useWorktreeMetaWorkspace } from '@/components/sidebar/workspace-card/metadata/use-worktree-meta-workspace'
import { useState, Suspense, useContext } from 'react'
import { FolderTree, GitBranch, MessageCircle, SquareTerminal, Folder, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { botGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { getActiveSidebarWorkspaceId } from '../../../../shared/workspace/identity/workspace-scope'
import { selectBotGroupRoomTab } from '@/lib/bot-group-catalog'
import { useMediaQuery } from '@/hooks/use-media-query'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { ProjectChatHeader } from '@/components/bots/ProjectChatHeader'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useActiveConversationWorkspace } from '@/lib/conversation-workspace-origin'

const Room = lazyWithRetry(() =>
  import('@/components/bots/BotGroupChat').then((m) => ({ default: m.BotGroupChat }))
)

export function ConversationWorkspaceHeader({
  group,
  roomId,
  projectIsGit
}: {
  group: BotGroup
  roomId: string
  projectIsGit: boolean
}) {
  const nav = useContext(RoomNavigationContext)
  const t = useTranslate()
  const offline = useBotHostOffline(group.hostId)
  const origin = useActiveConversationWorkspace()
  const activeId = useAppStore((s) =>
    getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
  )
  const activeModal = useAppStore((s) => s.activeModal)
  const { worktree, isFolderWorkspace } = useWorktreeMetaWorkspace({
    worktreeId: activeId ?? '',
    ownerRepoId: null,
    executionHostId: group.hostId
  })
  const task = activeId === group.taskWorkspace?.workspaceId ? group.taskWorkspace : undefined
  const right = useAppStore((s) => s.rightSidebarOpen)
  const selected = useAppStore((s) => s.rightSidebarTab)
  const tab = useAppStore((s) => selectBotGroupRoomTab(s, group, roomId))
  const roomy = useMediaQuery('(min-width: 900px)')
  const [chatOpen, setChatOpen] = useState(true)
  const thread = roomId === group.id ? undefined : roomId
  const toggle = (key: 'explorer' | 'source-control') => {
    const s = useAppStore.getState()
    s.setRightSidebarTab(key)
    s.setRightSidebarOpen(!right || selected !== key)
  }
  const newTerminal = () => {
    if (!activeId || activeId !== origin?.workspace) {
      return
    }
    const s = useAppStore.getState()
    const target = s.activeGroupIdByWorktree[activeId] ?? s.ensureWorktreeRootGroup(activeId)
    void s
      .openNewTerminalTabInActiveWorkspace(target)
      .catch((e: unknown) => toast.error(botErrorText(e)))
  }
  return (
    <>
      <div className="messenger-workspace-heading @container/room">
        <ProjectChatHeader
          group={botGroupRoom(group, thread)}
          threadId={thread}
          hasAgenda={group.conversationKind === 'task'}
          offline={offline}
          onChange={() =>
            void refreshBotHostGroups(group.hostId).catch((e: unknown) =>
              toast.error(botErrorText(e))
            )
          }
        />
        <div className="flex min-w-0 items-center gap-1 border-t bg-muted/40 px-3 py-1">
          {roomy && tab && (
            <Button
              size="xs"
              variant={chatOpen ? 'secondary' : 'ghost'}
              aria-pressed={chatOpen}
              onClick={() => setChatOpen(!chatOpen)}
            >
              <MessageCircle />
              {t('room.chatAlongside', 'Side-by-side chat')}
            </Button>
          )}
          <Button
            size="xs"
            variant="ghost"
            aria-pressed={right && selected === 'explorer'}
            onClick={() => toggle('explorer')}
          >
            <FolderTree />
            {t('room.files', 'Files')}
          </Button>
          {projectIsGit && !isFolderWorkspace && (
            <Button
              size="xs"
              variant="ghost"
              aria-pressed={right && selected === 'source-control'}
              onClick={() => toggle('source-control')}
            >
              <GitBranch />
              {t('messenger.changes', 'Changes')}
            </Button>
          )}
          {activeId === origin?.workspace && (
            <Button size="xs" variant="ghost" disabled={offline} onClick={newTerminal}>
              <SquareTerminal />
              {t('room.terminal', 'New terminal')}
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            className="ml-auto"
            aria-label={t('room.closePanel', 'Close panel')}
            onClick={() => nav?.inspect(null)}
          >
            <X />
          </Button>
          {worktree && (
            <Button
              size="xs"
              variant="ghost"
              className="min-w-0 max-w-[40%]"
              aria-label={t('workspace.links.details', 'Workspace details')}
              title={worktree.path}
              onClick={() =>
                useAppStore.getState().openModal('edit-meta', {
                  worktreeId: worktree.id,
                  repoId: worktree.repoId,
                  executionHostId: group.hostId,
                  currentDisplayName: worktree.displayName,
                  currentIssue: worktree.linkedIssue,
                  currentPR: worktree.linkedPR,
                  currentComment: worktree.comment
                })
              }
            >
              {isFolderWorkspace ? <Folder /> : <GitBranch />}
              <span className="truncate font-mono text-xs">
                {task?.kind === 'git'
                  ? task.branch
                  : worktree.displayName || worktree.branch || worktree.path}
              </span>
            </Button>
          )}
        </div>
      </div>
      <SidebarModalHost activeModal={activeModal} />
      {roomy && chatOpen && tab && (
        <aside
          aria-label={group.name}
          className="messenger-workspace-companion"
          data-messenger-chat=""
        >
          <Suspense fallback={null}>
            <Room
              messenger
              companion
              hostId={group.hostId}
              roomId={roomId}
              tabId={tab.id}
              isVisible
              isFocusedGroup={false}
            />
          </Suspense>
        </aside>
      )}
    </>
  )
}
