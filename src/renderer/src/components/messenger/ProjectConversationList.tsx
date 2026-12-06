import { MessengerColumn } from './MessengerColumn'
import {
  saveMessengerDirectoryWidth,
  useMessengerDirectoryWidth
} from '@/lib/project-chat-selection'
import { selectedChatProjectKey } from '@/lib/project-chat-selection'
import { SquarePen, Users, UserRoundPlus, ArchiveRestore } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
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
  section,
  rooms,
  unassigned,
  contacts,
  activeRoom,
  contact,
  supported,
  detail,
  onCreate,
  onOpen,
  onContact,
  onReveal
}: {
  project: Project
  section: MessengerSection
  rooms: readonly BotGroup[]
  unassigned: readonly BotGroup[]
  contacts: readonly Bot[]
  activeRoom?: string
  contact?: Bot
  supported: boolean
  detail: boolean
  onCreate: (kind: 'task' | 'direct' | 'contact') => void
  onOpen: (group: BotGroup) => void
  onReveal: () => void
  onContact: (bot: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const width = useMessengerDirectoryWidth()
  const title =
    section === 'messages'
      ? t('messenger.messages', 'Messages')
      : t('messenger.contacts', 'Contacts')
  return (
    <MessengerColumn
      side="left"
      width={width}
      onResize={saveMessengerDirectoryWidth}
      min={224}
      max={480}
      label={t('messenger.resizeList', 'Resize conversation list')}
      className={cn(
        'relative flex min-h-0 shrink-0 @max-[660px]/messenger:flex-1',
        detail && '@max-[660px]/messenger:hidden'
      )}
    >
      <section
        data-messenger-directory=""
        aria-label={section === 'messages' ? t('projectChats.title', 'Project chats') : title}
        className="messenger-list-column flex w-full min-w-0 flex-col gap-3 border-r"
      >
        <div className="flex items-center gap-1.5 px-4 pt-5">
          <h1 className="min-w-0 flex-1 truncate text-xl font-semibold">{title}</h1>
          {section === 'messages' ? (
            <>
              <Button
                variant="messenger-primary"
                size="sm"
                aria-label={t('projectChats.newDirect', 'New direct chat')}
                disabled={!supported}
                onClick={() => onCreate('direct')}
              >
                <SquarePen />
                {t('messenger.compose', 'New chat')}
              </Button>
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
            onReveal={onReveal}
          />
        ) : (
          <ContactDirectory
            key={project.key}
            bots={contacts}
            selectedId={contact?.id}
            onSelect={onContact}
            onReveal={onReveal}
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
    </MessengerColumn>
  )
}
