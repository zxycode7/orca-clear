import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { callBotRpc } from '@/lib/bot-hosts'
import { useBots } from '@/lib/bot-catalog'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  ProjectChatHistoryPage,
  ProjectChatHistoryQuery
} from '../../../../shared/bots/project-chat-history'
import { botErrorText } from './bot-presentation'

import { projectChatCitation } from '../../../../shared/bots/project-chat-citation'
type Filters = Pick<ProjectChatHistoryQuery, 'query' | 'author' | 'since' | 'until'>

export function ProjectChatHistory({
  group,
  threadId,
  initialMessageId,
  onClose
}: {
  group: BotGroup
  threadId?: string
  initialMessageId?: string
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useBots()
  const [query, setQuery] = useState('')
  const [author, setAuthor] = useState('')
  const [from, setFrom] = useState('')
  const [until, setUntil] = useState('')
  const [submitted, setSubmitted] = useState<Filters>({})
  const [results, setResults] = useState<ProjectChatHistoryPage | null>(null)
  const [detail, setDetail] = useState<{ id: string; page: ProjectChatHistoryPage } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const newest = useRef(0)
  const read = useCallback(
    async (input: ProjectChatHistoryQuery) => {
      const request = ++newest.current
      setBusy(true)
      setError(null)
      try {
        const page = await callBotRpc<ProjectChatHistoryPage>(
          { hostId: group.hostId },
          'bots.groups.history',
          { ...input, groupId: group.id, threadId }
        )
        if (request !== newest.current) {
          return
        }
        if (input.messageId) {
          setDetail({ id: input.messageId, page })
        } else {
          setDetail(null)
          setSubmitted(input)
          setResults((previous) =>
            input.before !== undefined && previous
              ? { entries: [...previous.entries, ...page.entries], nextBefore: page.nextBefore }
              : page
          )
        }
      } catch (cause) {
        if (request === newest.current) {
          setDetail(null)
          setResults(null)
          setError(botErrorText(cause))
        }
      }
      if (request === newest.current) {
        setBusy(false)
      }
    },
    [group.hostId, group.id, threadId]
  )
  const invalidate = useCallback(() => {
    newest.current++
  }, [])
  useEffect(() => {
    void read(initialMessageId ? { messageId: initialMessageId } : {})
    return invalidate
  }, [initialMessageId, read, invalidate])
  const shown = detail?.page ?? results
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent scrollable className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('projectChats.history', 'Chat history')}</DialogTitle>
        </DialogHeader>
        {!detail ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              void read({
                query: query.trim() || undefined,
                author: author || undefined,
                since: from ? new Date(`${from}T00:00:00`).getTime() : undefined,
                until: until ? new Date(`${until}T23:59:59.999`).getTime() : undefined
              })
            }}
          >
            <div className="flex gap-2">
              <Input
                autoFocus
                maxLength={256}
                aria-label={t('projectChats.searchMessages', 'Search messages')}
                placeholder={t('projectChats.searchMessages', 'Search messages')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button type="submit" disabled={busy}>
                {t('projectChats.search', 'Search')}
              </Button>
            </div>
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">
                {t('components.workspace.cleanup.browse.filters', 'Filters')}
              </summary>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <Select
                  value={author ? `author:${author}` : 'all'}
                  onValueChange={(value) => setAuthor(value === 'all' ? '' : value.slice(7))}
                >
                  <SelectTrigger size="sm" aria-label={t('gitGraph.author', 'Author')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">
                      {t('projectChats.allAuthors', 'All authors')}
                    </SelectItem>
                    <SelectItem value="author:owner">{t('bots.groups.you', 'You')}</SelectItem>
                    {group.members.map((member) => (
                      <SelectItem key={member.botId} value={`author:${member.botId}`}>
                        {bots.find((bot) => bot.hostId === group.hostId && bot.id === member.botId)
                          ?.name ?? member.botId}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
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
            </details>
          </form>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start"
            onClick={() => {
              newest.current++
              setDetail(null)
              setBusy(false)
              setError(null)
              if (!results) {
                void read({})
              }
            }}
          >
            {t('projectChats.backResults', 'Back to results')}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        {shown && (
          <div
            aria-busy={busy}
            className="scrollbar-sleek max-h-80 space-y-2 overflow-y-auto"
            aria-live="polite"
          >
            {shown.entries.map((entry) => {
              const sender =
                entry.authorId === 'owner' ? t('bots.groups.you', 'You') : entry.authorName
              const label = `${sender} · ${uiDateTimeFormat({ dateStyle: 'short', timeStyle: 'short' }).format(entry.createdAt)}`
              const end = entry.offset + [...entry.text].length
              return detail ? (
                <article
                  key={entry.id}
                  aria-current={detail.id === entry.id ? 'true' : undefined}
                  className="space-y-1 rounded-md border p-2 aria-current:bg-muted"
                >
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="whitespace-pre-wrap break-words text-sm">{entry.text}</p>
                  {entry.attachments.map((name, i) => (
                    <span key={`${i}-${name}`} className="mr-2 text-xs text-muted-foreground">
                      {name}
                    </span>
                  ))}
                  <div className="flex gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => {
                        const caption = t('projectChats.history', 'Chat history')
                        void Promise.resolve(
                          window.api.ui.writeClipboardText(projectChatCitation(caption, entry.id))
                        ).catch((cause) => toast.error(botErrorText(cause)))
                      }}
                    >
                      {t('projectChats.copyReference', 'Copy message reference')}
                    </Button>
                    {end < entry.length && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void read({ messageId: entry.id, offset: end })}
                      >
                        {t('projectChats.moreText', 'Read more')}
                      </Button>
                    )}
                  </div>
                </article>
              ) : (
                <button
                  type="button"
                  key={entry.id}
                  disabled={busy}
                  className="block w-full rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring"
                  onClick={() => void read({ messageId: entry.id })}
                >
                  <span className="block text-xs text-muted-foreground">{label}</span>
                  <span className="line-clamp-2 break-words text-sm">
                    {entry.text || entry.attachments.join(', ')}
                  </span>
                </button>
              )
            })}
            {shown.entries.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {t('bots.search.noMatches', 'No matches')}
              </p>
            )}
            {!detail && shown.nextBefore !== null && (
              <Button
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void read({ ...submitted, before: shown.nextBefore ?? undefined })}
              >
                {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
