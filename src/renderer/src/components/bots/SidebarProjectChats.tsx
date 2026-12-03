import { useMemo, useRef, useState } from 'react'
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
import { useRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/use-runtime-environment-capability'
import {
  getRepoExecutionHostId,
  parseRoutableExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botErrorText } from './bot-presentation'
import { ProjectChatMembersDialog } from './ProjectChatMembersDialog'
import { useBotHostLabels } from './use-bot-host-label'

const PROJECT = 'orca.projectChats.selectedProject'
const ROOM = 'orca.projectChats.lastChat:'
function readChoice(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function remember(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* Selection still works for this window. */
  }
}

export function SidebarProjectChats(): React.JSX.Element | null {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const activeRepo = useAppStore((s) => s.activeRepoId)
  const activeRoom = useAppStore(selectActiveBotGroupRoomId)
  const groups = useBotGroups()
  const [picked, setPicked] = useState(() => readChoice(PROJECT))
  const [creating, setCreating] = useState<'direct' | 'task' | null>(null)
  const adopting = useRef(false)
  const [archives, setArchives] = useState(false)
  const projects = useMemo(
    () =>
      repos.map((repo) => {
        const hostId = getRepoExecutionHostId(repo)
        return {
          id: repo.id,
          hostId,
          name: repo.displayName,
          path: repo.path,
          key: JSON.stringify([hostId, repo.id])
        }
      }),
    [repos]
  )
  const hosts = useBotHostLabels(projects.map((p) => p.hostId))
  const project =
    projects.find((p) => p.key === picked) ??
    projects.find((p) => p.id === activeRepo) ??
    projects[0]
  const host = project && parseRoutableExecutionHostId(project.hostId)
  const remoteSupport = useRuntimeEnvironmentCapability(
    host?.kind === 'runtime' ? host.environmentId : null,
    BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY
  )
  const supported = host?.kind === 'local' || remoteSupport
  const rooms = useMemo(
    () =>
      groups
        .filter((g) => project && g.projectId === project.id && g.hostId === project.hostId)
        .toSorted((a, b) => (b.latest?.at ?? b.createdAt) - (a.latest?.at ?? a.createdAt)),
    [groups, project]
  )
  const open = (group: BotGroup, key: string) => {
    void openBotGroup(group)
      .then(() => remember(ROOM + key, group.id))
      .catch((e) => toast.error(botErrorText(e)))
  }
  if (!project) {
    return null
  }
  const unassigned = groups.filter((g) => !g.projectId && g.hostId === project.hostId)
  const adopt = async (group: BotGroup) => {
    if (adopting.current) {
      return
    }
    adopting.current = true
    try {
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
      open(adopted, project.key)
    } catch (e) {
      toast.error(botErrorText(e))
    }
    adopting.current = false
  }
  const archiveList = rooms.some((g) => g.archived)
  const visible = rooms.filter((g) => Boolean(g.archived) === (archives && archiveList))
  const startDirect = t('projectChats.newDirect', 'New direct chat')
  const startTask = t('projectChats.newTask', 'New task group')
  const activateProject = (key: string) => {
    setPicked(key)
    remember(PROJECT, key)
    setArchives(false)
    setCreating(null)
    const target = projects.find((p) => p.key === key)
    const previous = readChoice(ROOM + key)
    const room =
      target &&
      groups.find(
        (g) => g.id === previous && g.hostId === target.hostId && g.projectId === target.id
      )
    if (room && !room.archived) {
      open(room, key)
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
              onClick={() => open(g, project.key)}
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
          onCreated={(g) => remember(ROOM + project.key, g.id)}
        />
      )}
    </section>
  )
}
