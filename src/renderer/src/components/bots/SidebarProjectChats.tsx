import { adoptProjectChat } from '@/lib/project-chat-create'
import { useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  MessageSquare,
  MessageSquarePlus,
  MoreHorizontal,
  Plus,
  Users
} from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { useBotGroups, refreshBotHostGroups } from '@/lib/bot-group-list'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { lastProjectRoom, selectChatProject } from '@/lib/project-chat-selection'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botErrorText } from './bot-presentation'
import { ProjectChatMembersDialog } from './ProjectChatMembersDialog'
import { useBotHostLabels } from './use-bot-host-label'

export function SidebarProjectChats(): React.JSX.Element | null {
  const t = useTranslate()
  const activeRoom = useAppStore(selectActiveBotGroupRoomId)
  const groups = useBotGroups()
  const [creating, setCreating] = useState<'direct' | 'task' | null>(null)
  const adopting = useRef(false)
  const [archives, setArchives] = useState(false)
  const { projects, project, supported, rooms } = useProjectChatDirectory(groups)
  const hosts = useBotHostLabels(projects.map((p) => p.hostId))
  const open = (group: BotGroup) =>
    void openBotGroup(group).catch((e) => toast.error(botErrorText(e)))
  if (!project) {
    return (
      <Button
        variant="ghost"
        className="justify-start"
        onClick={() => useAppStore.getState().setActiveView('messages')}
      >
        <MessageSquare />
        {t('messenger.chooseProject', 'Choose a project')}
      </Button>
    )
  }
  const unassigned = groups.filter((g) => !g.projectId && g.hostId === project.hostId)
  const adopt = async (group: BotGroup) => {
    if (adopting.current) {
      return
    }
    adopting.current = true
    try {
      const adopted = await adoptProjectChat(project, group)
      open(adopted)
    } catch (e) {
      toast.error(botErrorText(e))
    }
    adopting.current = false
  }
  const archiveList = rooms.some((g) => g.archived)
  const visible = rooms.filter((g) => Boolean(g.archived) === (archives && archiveList))
  const startDirect = t('projectChats.newDirect', 'New direct chat')
  const startTask = t('projectChats.newTask', 'New group chat')
  const activateProject = (key: string) => {
    selectChatProject(key)
    setArchives(false)
    setCreating(null)
    const target = projects.find((p) => p.key === key)
    const previous = lastProjectRoom(key)
    const room =
      target &&
      groups.find(
        (g) => g.id === previous && g.hostId === target.hostId && g.projectId === target.id
      )
    if (room && !room.archived) {
      open(room)
    }
  }
  return (
    <section
      aria-label={t('projectChats.title', 'Project chats')}
      className="flex shrink-0 flex-col border-b px-2 py-2"
    >
      <h2 className="px-1 pb-1 text-xs font-semibold text-muted-foreground">
        {t('projectChats.title', 'Project chats')}
      </h2>
      <div className="flex min-w-0 items-center gap-1">
        <Select value={project.key} onValueChange={activateProject}>
          <SelectTrigger
            size="sm"
            className="h-7 min-w-0 flex-1"
            aria-label={t('projectChats.selectProject', 'Select chat project')}
          >
            <SelectValue>{project.name}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                <span className="block">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {hosts.get(p.hostId) ?? t('bots.groups.thisComputer', 'This computer')} · {p.path}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={!supported}
              aria-label={startDirect}
              onClick={() => setCreating('direct')}
            >
              <MessageSquarePlus />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{startDirect}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              disabled={!supported}
              aria-label={startTask}
              onClick={() => setCreating('task')}
            >
              <Plus />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{startTask}</TooltipContent>
        </Tooltip>
      </div>
      {supported && unassigned.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost" className="self-start">
              <MoreHorizontal />
              {t('projectChats.adoptGroup', 'Move an existing group here')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <div className="scrollbar-sleek max-h-64 overflow-y-auto">
              <DropdownMenuLabel>{project.name}</DropdownMenuLabel>
              {unassigned.map((g) => (
                <DropdownMenuItem key={g.id} onSelect={() => void adopt(g)}>
                  {g.name}
                </DropdownMenuItem>
              ))}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {archiveList && (
        <Button
          variant="ghost"
          size="xs"
          className="self-start"
          onClick={() => setArchives(!archives)}
        >
          <Archive />
          {archives
            ? t('projectChats.active', 'Active chats')
            : t('projectChats.archived', 'Archived chats')}
        </Button>
      )}
      {!supported && (
        <p className="px-1 pt-1 text-xs text-muted-foreground">
          {t('projectChats.unavailable', 'Project chats are unavailable on this host.')}
        </p>
      )}
      {visible.length === 0 && supported && (
        <Button
          variant="ghost-muted"
          size="xs"
          className="mt-1 justify-start"
          onClick={() => setCreating('task')}
        >
          <Users />
          {startTask}
        </Button>
      )}
      <div className="worktree-sidebar-scrollbar max-h-48 overflow-y-auto">
        {visible.map((g) => (
          <div key={g.id} className="flex min-w-0 items-center gap-1">
            <Button
              variant={g.id === activeRoom ? 'secondary' : 'ghost'}
              size="sm"
              aria-current={g.id === activeRoom ? 'page' : undefined}
              data-current={g.id === activeRoom}
              className="h-auto min-w-0 flex-1 justify-start"
              onClick={() => open(g)}
            >
              {g.conversationKind === 'direct' ? <MessageSquare /> : <Users />}
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate">{g.name}</span>
                {g.latest?.text && (
                  <span className="block truncate text-xs font-normal text-muted-foreground">
                    {g.latest.authorName ? `${g.latest.authorName} · ` : ''}
                    {g.latest.text}
                  </span>
                )}
              </span>
            </Button>
            {g.archived && (
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('projectChats.restore', 'Restore {{name}}', { name: g.name })}
                onClick={() =>
                  void callBotGroupRpc(g, 'bots.groups.update', {
                    groupId: g.id,
                    revision: g.revision,
                    archived: false
                  })
                    .then(() => refreshBotHostGroups(g.hostId))
                    .catch((e) => toast.error(botErrorText(e)))
                }
              >
                <ArchiveRestore />
              </Button>
            )}
          </div>
        ))}
      </div>
      {creating && (
        <ProjectChatMembersDialog
          key={project.key}
          project={project}
          kind={creating}
          onClose={() => setCreating(null)}
        />
      )}
    </section>
  )
}
