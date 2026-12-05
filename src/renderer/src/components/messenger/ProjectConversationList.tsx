import { selectedChatProjectKey } from '@/lib/project-chat-selection'
import { Folder, FolderPlus, SquarePen, Users, UserRoundPlus, ArchiveRestore } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import { adoptProjectChat } from '@/lib/project-chat-create'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { botErrorText } from '@/components/bots/bot-presentation'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { ConversationList } from './ConversationList'
import { ContactDirectory } from './ContactDirectory'
import type { MessengerSection } from './MessengerRail'

type Project = ReturnType<typeof useProjectChatDirectory>['projects'][number]

function Action({
  label,
  onClick,
  disabled,
  children
}: {
  label: string
  onClick: () => void
  disabled?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={disabled}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function ProjectConversationList({
  project,
  projects,
  hosts,
  section,
  rooms,
  unassigned,
  contacts,
  activeRoom,
  contact,
  supported,
  adding,
  detail,
  onChooseProject,
  onAddProject,
  onCreate,
  onOpen,
  onContact
}: {
  project: Project
  projects: readonly Project[]
  hosts: ReadonlyMap<string, string>
  section: MessengerSection
  rooms: readonly BotGroup[]
  unassigned: readonly BotGroup[]
  contacts: readonly Bot[]
  activeRoom?: string
  contact?: Bot
  supported: boolean
  adding: boolean
  detail: boolean
  onChooseProject: (key: string) => void
  onAddProject: () => void
  onCreate: (kind: 'task' | 'direct' | 'contact') => void
  onOpen: (group: BotGroup) => void
  onContact: (bot: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const title =
    section === 'messages'
      ? t('messenger.messages', 'Messages')
      : t('messenger.contacts', 'Contacts')
  const location = (p: Project) =>
    `${hosts.get(p.hostId) ?? t('bots.groups.thisComputer', 'This computer')} · ${p.path}`
  return (
    <section
      aria-label={section === 'messages' ? t('projectChats.title', 'Project chats') : title}
      className={cn(
        'flex w-72 shrink-0 flex-col gap-3 border-r bg-background @min-[1100px]/messenger:w-80 @max-[660px]/messenger:w-auto @max-[660px]/messenger:flex-1',
        detail && '@max-[660px]/messenger:hidden'
      )}
    >
      <div className="flex items-center gap-1 border-b px-3 py-2">
        <Select value={project.key} onValueChange={onChooseProject}>
          <SelectTrigger
            aria-label={t('projectChats.selectProject', 'Select chat project')}
            title={location(project)}
            surface="identity"
            className="min-w-0 flex-1 justify-start"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-callout-note/10 text-callout-note">
              <Folder className="size-5" />
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-sm font-semibold">
                <SelectValue>{project.name}</SelectValue>
              </span>
              <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
                <span className="shrink-0">
                  {hosts.get(project.hostId) ?? t('bots.groups.thisComputer', 'This computer')} ·
                </span>
                <span dir="rtl" className="min-w-0 truncate text-left">
                  <bdi dir="ltr">{project.path}</bdi>
                </span>
              </span>
            </span>
          </SelectTrigger>
          <SelectContent>
            {projects.map((p) => (
              <SelectItem key={p.key} value={p.key}>
                <span className="block">{p.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{location(p)}</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Action
          label={t('messenger.openFolder', 'Open a project folder')}
          disabled={adding}
          onClick={onAddProject}
        >
          <FolderPlus />
        </Action>
      </div>
      <div className="flex items-center gap-1 px-4">
        <h1 className="min-w-0 flex-1 truncate text-lg font-semibold">{title}</h1>
        {section === 'messages' ? (
          <>
            <Action
              label={t('projectChats.newDirect', 'New direct chat')}
              disabled={!supported}
              onClick={() => onCreate('direct')}
            >
              <SquarePen />
            </Action>
            <Action
              label={t('projectChats.newTask', 'New group chat')}
              disabled={!supported}
              onClick={() => onCreate('task')}
            >
              <Users />
            </Action>
          </>
        ) : (
          <Action
            label={t('messenger.newContact', 'Add contact')}
            onClick={() => onCreate('contact')}
          >
            <UserRoundPlus />
          </Action>
        )}
      </div>
      {section === 'messages' ? (
        <ConversationList
          key={project.key}
          rooms={rooms}
          bots={contacts}
          activeId={activeRoom}
          onOpen={onOpen}
        />
      ) : (
        <ContactDirectory
          key={project.key}
          bots={contacts}
          selectedId={contact?.id}
          onSelect={onContact}
        />
      )}
      {section === 'messages' && supported && unassigned.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="m-2 justify-start">
              <ArchiveRestore />
              {t('projectChats.adoptGroup', 'Move an existing group here')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>{project.name}</DropdownMenuLabel>
            {unassigned.map((g) => (
              <DropdownMenuItem
                key={g.id}
                onSelect={() =>
                  void adoptProjectChat(project, g)
                    .then((adopted) => {
                      if (selectedChatProjectKey() === project.key) {
                        onOpen(adopted)
                      }
                    })
                    .catch((e: unknown) => toast.error(botErrorText(e)))
                }
              >
                {g.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </section>
  )
}
