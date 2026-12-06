import { cn } from '@/lib/class-names'
import { ConversationTabs, RoomNavigationContext } from '@/components/messenger/ConversationTabs'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useBots } from '@/lib/bot-catalog'
import { ConversationAvatar } from '@/components/messenger/ConversationAvatar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useContext, useState } from 'react'
import { Square, Archive, FolderOpen, Search, Users, MoreHorizontal, ListTree } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { callBotRpc } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { revealProjectChatWorkspace } from '@/lib/project-chat-workspace'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotTaskFolderChange } from '../../../../shared/bots/bot-task-workspace'
import { useBotAccessPlace } from './use-bot-access-place'
import { ProjectChatHistory } from './ProjectChatHistory'
import { ProjectChatMembersDialog } from './ProjectChatMembersDialog'
import { botErrorText } from './bot-presentation'
import { refreshBotHostGroups } from '@/lib/bot-group-list'

export function ProjectChatHeader({
  group,
  offline,
  runCount,
  hasAgenda,
  threadId,
  onStop,
  onChange
}: {
  group: BotGroup
  offline: boolean
  hasAgenda?: boolean
  runCount?: number
  threadId?: string
  onStop?: () => void
  onChange: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nav = useContext(RoomNavigationContext)
  const openHistory = () => (nav ? nav.inspect({ kind: 'library' }) : setPanel('history'))
  const [panel, setPanel] = useState<'members' | 'history' | 'changes' | null>(null)
  const [folderChanges, setFolderChanges] = useState<BotTaskFolderChange[]>([])
  const [nextCursor, setNextCursor] = useState<string>()
  const [busy, setBusy] = useState(false)
  const place = useBotAccessPlace(group.hostId)
  const project = useAppStore((state) =>
    state.repos.find(
      (entry) => entry.id === group.projectId && getRepoExecutionHostId(entry) === group.hostId
    )
  )
  const catalog = useBots()
  const members = catalog.filter(
    (bot) => bot.hostId === group.hostId && group.members.some((member) => member.botId === bot.id)
  )
  const leadId = group.replyMode.kind === 'bot' ? group.replyMode.botId : null
  const lead = members.find((bot) => bot.id === leadId)
  const ws = group.taskWorkspace
  const operate = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      toast.error(botErrorText(e))
    }
    setBusy(false)
  }
  const loadChanges = async (after?: string) => {
    const page = await callBotRpc<{ changes: BotTaskFolderChange[]; nextCursor?: string }>(
      group,
      'bots.groups.workspaceChanges',
      { groupId: group.id, after }
    )
    setFolderChanges((previous) => (after ? [...previous, ...page.changes] : page.changes))
    setNextCursor(page.nextCursor)
    setPanel('changes')
  }
  const openWorkspace = async () => {
    if ((await revealProjectChatWorkspace(group)) && ws?.kind === 'git') {
      const state = useAppStore.getState()
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
    }
  }
  const action = (label: string, icon: React.ReactNode, run: () => void) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className={nav ? '@max-[420px]/room:hidden' : undefined}
          onClick={run}
          disabled={busy || offline}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
  const archiveRoom = () =>
    void operate(async () => {
      const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
        group,
        'bots.groups.update',
        { groupId: group.id, revision: group.revision, archived: !group.archived }
      )
      onChange(saved)
      if (saved.archived && ws) {
        const status = await callBotRpc<{
          workingChanges: number | null
          unmergedCommits: number | null
        }>(group, 'bots.groups.workspaceStatus', { groupId: group.id }).catch(() => null)
        const unknown = t('projectChats.unknownCount', 'Unknown')
        const files = t('projectChats.archiveChanges', 'Changed files: {{value}}', {
          value: status?.workingChanges ?? unknown
        })
        const ahead = t('projectChats.archiveAhead', 'Commits ahead of base: {{value}}', {
          value: status?.unmergedCommits ?? unknown
        })
        toast(files, { description: ws.kind === 'git' ? ahead : undefined })
      }
      await refreshBotHostGroups(group.hostId)
    })
  return (
    <>
      <header
        className={cn(
          'flex min-w-0 shrink-0 items-center gap-2 bg-background px-5',
          nav ? 'pb-1.5 pt-4' : 'border-b py-3'
        )}
      >
        <ConversationAvatar group={group} members={members} className="mr-1 size-10" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-foreground">{group.name}</h2>
          <p
            className="truncate text-xs text-muted-foreground"
            role={offline ? 'status' : undefined}
          >
            {offline ? (
              t('projectChats.hostOffline', '{{host}} is offline. Reconnect to send.', {
                host: place.computer
              })
            ) : group.conversationKind === 'direct' ? (
              t('projectChats.direct', 'Direct chat')
            ) : (
              <>
                {t('messenger.memberCount', 'Members · {{count}}', {
                  count: group.members.length + (group.remoteMembers?.length ?? 0)
                })}
                {lead && <> · {t('messenger.lead', 'Led by {{name}}', { name: lead.name })}</>}
              </>
            )}
          </p>
        </div>
        {action(t('projectChats.history', 'Chat history'), <Search />, openHistory)}
        {!group.archived &&
          action(t('bots.groups.panel.settings', 'Group settings…'), <Users />, () =>
            setPanel('members')
          )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t('messenger.more', 'More options')}>
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {nav && (
              <>
                <DropdownMenuItem disabled={busy || offline} onSelect={openHistory}>
                  <Search />
                  {t('projectChats.history', 'Chat history')}
                </DropdownMenuItem>
                {!group.archived && (
                  <DropdownMenuItem disabled={busy || offline} onSelect={() => setPanel('members')}>
                    <Users />
                    {t('bots.groups.panel.settings', 'Group settings…')}
                  </DropdownMenuItem>
                )}
              </>
            )}
            {onStop && (
              <DropdownMenuItem disabled={busy || offline} onSelect={onStop}>
                <Square />
                {t('components.native-chat.backgroundTasks.stopAll', 'Stop background tasks')}
              </DropdownMenuItem>
            )}
            {ws && (
              <DropdownMenuItem
                disabled={busy || offline}
                onSelect={nav ? () => nav.openWorkspace() : () => void operate(openWorkspace)}
              >
                <FolderOpen />
                {t('projectChats.openWorkspace', 'Open task workspace')}
              </DropdownMenuItem>
            )}
            {ws?.kind === 'folder' && (
              <DropdownMenuItem
                disabled={busy || offline}
                onSelect={() => void operate(() => loadChanges())}
              >
                <ListTree />
                {t('projectChats.folderChanges', 'Folder changes')}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={busy || offline} onSelect={archiveRoom}>
              <Archive />
              {group.archived
                ? t('projectChats.restore', 'Restore {{name}}', { name: group.name })
                : t('projectChats.archive', 'Archive chat')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {panel === 'members' && group.projectId && (
          <ProjectChatMembersDialog
            project={{
              id: group.projectId,
              name: project?.displayName ?? group.name,
              hostId: group.hostId
            }}
            kind={group.conversationKind ?? 'task'}
            group={group}
            onUpdated={onChange}
            onClose={() => setPanel(null)}
          />
        )}
        {panel === 'history' && (
          <ProjectChatHistory group={group} threadId={threadId} onClose={() => setPanel(null)} />
        )}
        {panel === 'changes' && (
          <Dialog
            open
            onOpenChange={(v) => {
              if (!v) {
                setPanel(null)
              }
            }}
          >
            <DialogContent scrollable aria-describedby={undefined}>
              <DialogHeader>
                <DialogTitle>{t('projectChats.folderChanges', 'Folder changes')}</DialogTitle>
              </DialogHeader>
              <div className="scrollbar-sleek max-h-80 overflow-y-auto">
                {folderChanges.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    {t('projectChats.clean', 'No changed files')}
                  </p>
                ) : (
                  folderChanges.map((change) => (
                    <div className="flex min-w-0 gap-2 py-1 text-sm" key={change.path}>
                      <span className="min-w-0 flex-1 break-all font-mono">{change.path}</span>
                      <span className="text-xs text-muted-foreground">
                        {change.kind === 'added'
                          ? t('projectChats.added', 'Added')
                          : change.kind === 'deleted'
                            ? t('projectChats.deleted', 'Deleted')
                            : t('projectChats.modified', 'Modified')}
                      </span>
                      {change.applyRevision && !change.conflict && (
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() =>
                            void operate(async () => {
                              await callBotRpc(group, 'bots.groups.applyFolderChange', {
                                groupId: group.id,
                                path: change.path,
                                revision: change.applyRevision
                              })
                              await loadChanges()
                            })
                          }
                        >
                          {t('projectChats.applyChange', 'Apply to project')}
                        </Button>
                      )}
                      {change.conflict && (
                        <span className="text-xs text-destructive">
                          {t('projectChats.conflict', 'Conflict')}
                        </span>
                      )}
                    </div>
                  ))
                )}
                {nextCursor && (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void operate(() => loadChanges(nextCursor))}
                  >
                    {t('projectChats.moreChanges', 'Load more changes')}
                  </Button>
                )}
              </div>
            </DialogContent>
          </Dialog>
        )}
      </header>
      <ConversationTabs agenda={hasAgenda} runCount={runCount} />
    </>
  )
}
