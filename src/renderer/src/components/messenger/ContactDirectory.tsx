import { useMemo, useState } from 'react'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { MessageCircle, SlidersHorizontal, UserRound } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { openBotSettingsPage } from '@/components/bots/bot-settings-open'
import { useBotSoulDescription } from '@/components/bots/bot-soul-description'
import { useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { MessengerSearch } from './ConversationList'

const noGroups = [] as const

export function ContactDirectory({
  bots,
  selectedId,
  onSelect
}: {
  bots: readonly Bot[]
  selectedId?: string
  onSelect: (bot: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLocaleLowerCase()
  const filtered = bots
    .filter((bot) => bot.name.toLocaleLowerCase().includes(needle))
    .toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <MessengerSearch
        value={query}
        onChange={setQuery}
        label={t('messenger.findContact', 'Search contacts')}
      />
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-2">
        {filtered.map((bot) => (
          <button
            key={bot.id}
            type="button"
            aria-current={bot.id === selectedId ? 'page' : undefined}
            onClick={() => onSelect(bot)}
            className={cn(
              'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              bot.id === selectedId && 'bg-callout-note/10'
            )}
          >
            <BotAvatar bot={bot} className="size-10 rounded-xl" />
            <span className="truncate text-sm font-medium">{bot.name}</span>
          </button>
        ))}
        {!filtered.length && (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            {needle
              ? t('messenger.noMatches', 'No matches')
              : t('messenger.noContacts', 'No contacts yet')}
          </p>
        )}
      </div>
    </>
  )
}

export function ContactProfile({
  bot,
  busy,
  canMessage,
  onMessage
}: {
  bot: Bot
  busy: boolean
  canMessage: boolean
  onMessage: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const homes = useBotHomeWorkspaces(
    useMemo(() => [bot], [bot]),
    noGroups
  )
  const home = homes.find(
    (place) => place.id === bot.folderWorkspaceId && getRepoExecutionHostId(place) === bot.hostId
  )
  const description = useBotSoulDescription(home ? { bot, folderPath: home.folderPath } : null)
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-8">
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <BotAvatar bot={bot} size="large" className="size-20 rounded-2xl text-xl" />
        <h2 className="mt-4 break-words text-xl font-semibold">{bot.name}</h2>
        {description && (
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
            {description}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <Button disabled={busy || !canMessage} onClick={onMessage}>
            <MessageCircle />
            {t('messenger.sendMessage', 'Send message')}
          </Button>
          <Button variant="outline" onClick={() => openBotSettingsPage(bot.id, 'soul')}>
            <SlidersHorizontal />
            {t('messenger.profile', 'Profile')}
          </Button>
        </div>
      </div>
    </div>
  )
}

export function MessengerEmpty({
  contacts,
  children
}: {
  contacts?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const Icon = contacts ? UserRound : MessageCircle
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="mb-1 grid size-14 place-items-center rounded-2xl bg-muted text-muted-foreground">
        <Icon className="size-7" strokeWidth={1.5} />
      </span>
      {children}
    </div>
  )
}
