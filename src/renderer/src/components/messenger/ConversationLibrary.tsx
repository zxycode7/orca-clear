import { useCallback, useEffect, useRef, useState } from 'react'
import { CalendarDays, Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { useBots } from '@/lib/bot-catalog'
import { botErrorText } from '@/components/bots/bot-presentation'
import { ConversationLibraryResults } from './ConversationLibraryResults'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/use-runtime-environment-capability'
import { BOTS_PROJECT_LIBRARY_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  ProjectChatHistoryEntry,
  ProjectChatHistoryPage,
  ProjectChatHistoryQuery
} from '../../../../shared/bots/project-chat-history'
import type { BotGroupRoomLinks } from '@/components/bots/use-bot-group-room-links'

type Category = NonNullable<ProjectChatHistoryQuery['category']>
function useLibraryResults(
  group: BotGroup,
  threadId: string | undefined,
  options: ProjectChatHistoryQuery
) {
  const [page, setPage] = useState<ProjectChatHistoryPage | null>(null)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(true)
  const generation = useRef(0)
  const { query, category, senderKind, author, since, until } = options
  const hostId = group.hostId
  const groupId = group.id
  const read = useCallback(
    async (before?: number) => {
      const request = ++generation.current
      setBusy(true)
      setError(undefined)
      try {
        const entries: ProjectChatHistoryEntry[] = []
        let nextBefore: number | null = before ?? null
        for (let batch = 0; batch < 8; batch++) {
          const result: ProjectChatHistoryPage = await callBotRpc(
            { hostId },
            'bots.groups.history',
            {
              groupId,
              threadId,
              query,
              category,
              senderKind,
              author,
              since,
              until,
              before: nextBefore ?? undefined
            }
          )
          if (request !== generation.current) {
            return
          }
          entries.push(...result.entries)
          nextBefore = result.nextBefore
          if (entries.length || nextBefore === null) {
            break
          }
        }
        setPage((old) => ({
          entries: before && old ? [...old.entries, ...entries] : entries,
          nextBefore
        }))
      } catch (e) {
        if (request === generation.current) {
          setError(botErrorText(e))
        }
      }
      if (request === generation.current) {
        setBusy(false)
      }
    },
    [groupId, hostId, threadId, query, category, senderKind, author, since, until]
  )
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    setPage(null)
    setBusy(true)
    setError(undefined)
    const timer = window.setTimeout(() => void read(), query ? 180 : 0)
    return () => {
      window.clearTimeout(timer)
      invalidate()
    }
  }, [read, query, invalidate])
  return { page, error, busy, read }
}

export function ConversationLibrary({
  group,
  threadId,
  onRead,
  links,
  tabId
}: {
  group: BotGroup
  threadId?: string
  onRead: (id: string) => void
  links: BotGroupRoomLinks
  tabId: string
}) {
  const t = useTranslate()
  const remote = runtimeTargetEnvironmentId(botTarget(group))
  const capable =
    useRuntimeEnvironmentCapability(remote, BOTS_PROJECT_LIBRARY_CAPABILITY) || remote === null
  const bots = useBots()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState<Category>('all')
  const [sender, setSender] = useState('all')
  const [dates, setDates] = useState(false)
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const { page, error, busy, read } = useLibraryResults(group, threadId, {
    query: query.trim() || undefined,
    category: capable ? category : undefined,
    senderKind: capable && (sender === 'human' || sender === 'bot') ? sender : undefined,
    author: sender === 'human' ? 'owner' : sender.startsWith('id:') ? sender.slice(3) : undefined,
    since: from ? new Date(`${from}T00:00:00`).getTime() : undefined,
    until: until ? new Date(`${until}T23:59:59.999`).getTime() : undefined
  })
  const filtered = Boolean(query || category !== 'all' || sender !== 'all' || from || until)
  const clearFilters = () => {
    setQuery('')
    setCategory('all')
    setSender('all')
    setFrom('')
    setUntil('')
  }
  const labels = {
    all: t('messenger.all', 'All'),
    message: t('messenger.messages', 'Messages'),
    file: t('room.files', 'Files'),
    link: t('room.links', 'Links'),
    delivery: t('room.deliveries', 'Deliveries')
  }
  return (
    <div
      className="@container/library flex min-h-0 flex-1 flex-col bg-background"
      data-room-library=""
    >
      <div className="space-y-3 border-b p-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            inset="leadingIcon"
            type="search"
            aria-label={t('projectChats.searchMessages', 'Search messages')}
            maxLength={256}
            placeholder={t('room.searchItems', 'Search messages, files and deliveries')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {capable && (
          <div
            className="messenger-filters flex flex-wrap"
            aria-label={t('room.contentType', 'Content type')}
          >
            {(['all', 'message', 'file', 'link', 'delivery'] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={category === kind}
                onClick={() => setCategory(kind)}
              >
                {labels[kind]}
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Select value={sender} onValueChange={setSender}>
            <SelectTrigger size="xs" density="compact" aria-label={t('gitGraph.author', 'Author')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('projectChats.allAuthors', 'All authors')}</SelectItem>
              <SelectItem value="human">{t('bots.groups.you', 'You')}</SelectItem>
              {capable && (
                <SelectItem value="bot">{t('room.botReplies', 'Bot messages')}</SelectItem>
              )}
              {group.members.map((m) => (
                <SelectItem key={m.botId} value={`id:${m.botId}`}>
                  {bots.find((b) => b.hostId === group.hostId && b.id === m.botId)?.name ?? m.botId}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            size="xs"
            variant={dates ? 'secondary' : 'ghost'}
            aria-expanded={dates}
            onClick={() => setDates(!dates)}
          >
            <CalendarDays />
            {[from, until].filter(Boolean).join(' – ') || t('room.date', 'Date')}
          </Button>
          {filtered && (
            <Button size="xs" variant="ghost" onClick={clearFilters}>
              {t('messenger.resetFilters', 'Clear filters')}
            </Button>
          )}
        </div>
        {dates && (
          <div className="flex flex-wrap gap-2 text-xs">
            <label>
              {t('projectChats.fromDate', 'From date')}
              <Input
                type="date"
                value={from}
                max={until || undefined}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              {t('projectChats.toDate', 'To date')}
              <Input
                type="date"
                value={until}
                min={from || undefined}
                onChange={(e) => setUntil(e.target.value)}
              />
            </label>
          </div>
        )}
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-3" aria-busy={busy}>
        {busy && !page && (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            {t('common.loading', 'Loading…')}
          </p>
        )}
        {page && (
          <ConversationLibraryResults
            entries={page.entries}
            group={group}
            roomId={threadId ?? group.id}
            onRead={onRead}
            links={links}
            tabId={tabId}
          />
        )}
        {error && (
          <div role="alert" className="p-3 text-sm text-destructive">
            {error}
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void read(page?.nextBefore ?? undefined)}
            >
              {t('common.retry', 'Retry')}
            </Button>
          </div>
        )}
        {!busy && !error && !page?.entries.length && (
          <p className="p-4 text-sm text-muted-foreground">
            {page?.nextBefore
              ? t('room.noPageMatch', 'No matches in this part of the history')
              : t('bots.search.noMatches', 'No matches')}
          </p>
        )}
        {page?.nextBefore != null && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void read(page.nextBefore ?? undefined)}
          >
            {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
          </Button>
        )}
      </div>
    </div>
  )
}
