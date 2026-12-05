import { useNow } from '@/lib/window-activity/use-now'
import { toast } from 'sonner'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { botErrorText } from '@/components/bots/bot-presentation'
import { Archive, ArchiveRestore, ChevronLeft, MessageSquare, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { isWorkspaceFlagSet } from '@/store/slices/workspace-attention/workspace-unread-flag-reads'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { ConversationAvatar } from './ConversationAvatar'

export function MessengerSearch({
  value,
  onChange,
  label
}: {
  value: string
  onChange: (value: string) => void
  label: string
}): React.JSX.Element {
  return (
    <div className="mx-3 flex h-9 items-center gap-2 rounded-lg bg-muted px-3 focus-within:ring-2 focus-within:ring-ring">
      <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <Input
        surface="embedded"
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1"
      />
    </div>
  )
}

function ConversationRow({
  group,
  members,
  active,
  open,
  time
}: {
  group: BotGroup
  members: readonly Bot[]
  active: boolean
  open: (group: BotGroup) => void
  time: string
}): React.JSX.Element {
  const t = useTranslate()
  const unread = useAppStore((s) =>
    isWorkspaceFlagSet(s, folderWorkspaceKey(group.folderWorkspaceId))
  )
  const latest = group.latest
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        data-current={active}
        onClick={() => open(group)}
        className={cn(
          'flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
          active && 'bg-callout-note/10 hover:bg-callout-note/10'
        )}
      >
        <span className="relative shrink-0">
          <ConversationAvatar group={group} members={members} />
          {unread && (
            <span
              aria-label={t('messenger.unread', 'Unread')}
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-background bg-chat-unread"
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm font-medium',
                unread && 'font-semibold'
              )}
            >
              {group.name}
            </span>
            <time
              dateTime={new Date(latest?.at ?? group.createdAt).toISOString()}
              className="shrink-0 text-xs tabular-nums text-muted-foreground"
            >
              {time}
            </time>
          </span>
          <span className="mt-1 block truncate text-xs text-muted-foreground">
            {latest?.text
              ? latest.authorName && group.conversationKind !== 'direct'
                ? `${latest.authorName} · ${latest.text}`
                : latest.text
              : members.map((bot) => bot.name).join(' · ') ||
                t('messenger.noMessages', 'No messages yet')}
          </span>
        </span>
      </button>
      {group.archived && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('projectChats.restore', 'Restore {{name}}', { name: group.name })}
          onClick={() =>
            void callBotGroupRpc(group, 'bots.groups.update', {
              groupId: group.id,
              revision: group.revision,
              archived: false
            })
              .then(() => refreshBotHostGroups(group.hostId))
              .catch((e: unknown) => toast.error(botErrorText(e)))
          }
        >
          <ArchiveRestore />
        </Button>
      )}
    </div>
  )
}

export function ConversationList({
  rooms,
  bots,
  activeId,
  onOpen
}: {
  rooms: readonly BotGroup[]
  bots: readonly Bot[]
  activeId?: string
  onOpen: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const locale = useIntlLocale()
  const time = useMemo(
    () => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }),
    [locale]
  )
  const date = useMemo(
    () => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }),
    [locale]
  )
  const byId = useMemo(() => new Map(bots.map((bot) => [bot.id, bot])), [bots])
  const needle = query.trim().toLocaleLowerCase(locale)
  const now = useNow(60_000, rooms.length > 0)
  const showArchived = archived && rooms.some((room) => room.archived)
  const today = new Date(now).toDateString()
  const rows = rooms
    .filter((room) => Boolean(room.archived) === showArchived)
    .flatMap((room) => {
      const members = room.members.flatMap((member) => byId.get(member.botId) ?? [])
      if (
        needle &&
        ![room.name, room.latest?.text, ...members.map((member) => member.name)].some((value) =>
          value?.toLocaleLowerCase(locale).includes(needle)
        )
      ) {
        return []
      }
      const when = new Date(room.latest?.at ?? room.createdAt)
      return [
        <ConversationRow
          key={room.id}
          group={room}
          members={members}
          active={room.id === activeId}
          open={onOpen}
          time={(when.toDateString() === today ? time : date).format(when)}
        />
      ]
    })
  return (
    <>
      <MessengerSearch
        value={query}
        onChange={setQuery}
        label={t('messenger.findChat', 'Search conversations')}
      />
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-2">
        {showArchived && (
          <Button variant="ghost" size="sm" onClick={() => setArchived(false)}>
            <ChevronLeft />
            {t('projectChats.active', 'Active chats')}
          </Button>
        )}
        {rows}
        {!rows.length && (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-sm text-muted-foreground">
            <MessageSquare className="size-5" />
            {needle
              ? t('messenger.noMatches', 'No matches')
              : t('messenger.noChats', 'No conversations yet')}
          </div>
        )}
      </div>
      {!archived && rooms.some((room) => room.archived) && (
        <Button
          variant="ghost-muted"
          size="sm"
          className="m-2 justify-start"
          onClick={() => setArchived(true)}
        >
          <Archive />
          {t('projectChats.archived', 'Archived chats')}
        </Button>
      )}
    </>
  )
}
