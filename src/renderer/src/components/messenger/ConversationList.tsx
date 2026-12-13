import { projectChatPreviewText } from '../../../../shared/bots/bot-group-mention-token'
import { MessengerSearch, navigateMessengerResults } from './MessengerSearch'
import { chatRoomDraftKey } from '@/lib/project-chat-selection'
import { subscribeToNativeChatComposerDraft } from '@/components/native-chat/drafts/native-chat-composer-draft-store'
import { readNativeChatDraftCache } from '@/components/native-chat/drafts/native-chat-draft-views'
import { useNow } from '@/lib/window-activity/use-now'
import { toast } from 'sonner'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { botErrorText } from '@/components/bots/bot-presentation'
import { Archive, ArchiveRestore, ChevronLeft, MessageSquare } from 'lucide-react'
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import { isWorkspaceFlagSet } from '@/store/slices/workspace-attention/workspace-unread-flag-reads'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { ConversationAvatar } from './ConversationAvatar'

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
  const draftKey = chatRoomDraftKey(group.id, group.hostId)
  const subscribeDraft = useCallback(
    (listener: () => void) =>
      active ? () => {} : subscribeToNativeChatComposerDraft(draftKey, listener),
    [draftKey, active]
  )
  const readDraft = useCallback(
    () => (active ? '' : readNativeChatDraftCache(draftKey)),
    [draftKey, active]
  )
  const draft = useSyncExternalStore(subscribeDraft, readDraft, readDraft)
  const latest = group.latest
  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-current={active ? 'page' : undefined}
        data-current={active}
        data-messenger-result={group.id}
        onClick={() => open(group)}
        className={cn(
          'messenger-chat-row flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
        )}
      >
        <span className="relative shrink-0">
          <ConversationAvatar group={group} members={members} />
          {unread && (
            <span
              aria-label={t('messenger.unread', 'Unread')}
              className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-background bg-chat-unread"
            />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm font-medium text-foreground',
                unread && 'font-semibold'
              )}
            >
              {group.name}
            </span>
            <time
              dateTime={new Date(latest?.at ?? group.createdAt).toISOString()}
              className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground"
            >
              {time}
            </time>
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {!active && draft.trim() ? (
              <>
                <span className="font-medium text-foreground">
                  {t('messenger.draft', 'Draft')} ·{' '}
                </span>
                {projectChatPreviewText(draft)}
              </>
            ) : latest?.text ? (
              latest.authorName && group.conversationKind !== 'direct' ? (
                `${latest.authorName} · ${projectChatPreviewText(latest.text)}`
              ) : (
                projectChatPreviewText(latest.text)
              )
            ) : (
              members.map((bot) => bot.name).join(' · ') ||
              t('messenger.noMessages', 'No messages yet')
            )}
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
  onOpen,
  onReveal
}: {
  rooms: readonly BotGroup[]
  bots: readonly Bot[]
  activeId?: string
  onOpen: (group: BotGroup) => void
  onReveal?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [archived, setArchived] = useState(false)
  const [kind, setKind] = useState<'all' | 'task' | 'direct'>('all')
  const filters = [
    { id: 'all' as const, label: t('messenger.all', 'All') },
    { id: 'task' as const, label: t('projectChats.task', 'Group chat') },
    { id: 'direct' as const, label: t('projectChats.direct', 'Direct chat') }
  ]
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
    .filter(
      (room) =>
        Boolean(room.archived) === showArchived &&
        (kind === 'all' || (room.conversationKind ?? 'task') === kind)
    )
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
        onReveal={onReveal}
      />
      <div
        className="messenger-filters flex items-center gap-1 px-3"
        role="group"
        aria-label={t('messenger.filter', 'Conversation type')}
      >
        {filters.map((item) => (
          <button
            type="button"
            key={item.id}
            aria-pressed={kind === item.id}
            onClick={() => setKind(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div
        className="scrollbar-sleek min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2"
        onKeyDown={navigateMessengerResults}
      >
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
            {needle || kind !== 'all'
              ? t('messenger.noMatches', 'No matches')
              : t('messenger.noChats', 'No conversations yet')}
            {(needle || kind !== 'all') && (
              <Button
                variant="ghost-muted"
                size="sm"
                onClick={() => {
                  setQuery('')
                  setKind('all')
                }}
              >
                {t('messenger.resetFilters', 'Clear filters')}
              </Button>
            )}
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
