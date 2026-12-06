import { useBotHostLabel } from '@/components/bots/use-bot-host-label'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useBotPurposes, useKnownBotPurposes } from '@/components/bots/use-bot-purposes'
import { botRefKey } from '@/lib/bot-hosts'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store'
import { botTarget } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { ConversationAvatar } from './ConversationAvatar'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  ChevronRight,
  MessageCircle,
  SlidersHorizontal,
  UserRound,
  Cpu,
  Monitor,
  PauseCircle
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { openBotSettingsPage } from '@/components/bots/bot-settings-open'
import { useBotSoulDescription } from '@/components/bots/bot-soul-description'
import { useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { MessengerSearch, navigateMessengerResults } from './MessengerSearch'

const RoleEditor = lazyWithRetry(() => import('./ContactRoleEditor'))
const noGroups = [] as const

export function ContactDirectory({
  bots,
  selectedId,
  onSelect,
  onReveal
}: {
  bots: readonly Bot[]
  selectedId?: string
  onReveal?: () => void
  onSelect: (bot: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const purposes = useBotPurposes()
  const needle = query.trim().toLocaleLowerCase()
  const filtered = bots
    .filter((bot) =>
      [bot.name, bot.agent, purposes.get(botRefKey(bot))].some((part) =>
        part?.toLocaleLowerCase().includes(needle)
      )
    )
    .toSorted((a, b) => a.name.localeCompare(b.name))
  return (
    <>
      <MessengerSearch
        value={query}
        onChange={setQuery}
        label={t('messenger.findContact', 'Search contacts')}
        onReveal={onReveal}
      />
      <div
        className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-2"
        onKeyDown={navigateMessengerResults}
      >
        {filtered.map((bot) => (
          <button
            key={bot.id}
            data-messenger-result={bot.id}
            type="button"
            data-current={bot.id === selectedId}
            aria-current={bot.id === selectedId ? 'page' : undefined}
            onClick={() => onSelect(bot)}
            className={cn(
              'messenger-chat-row flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
            )}
          >
            <BotAvatar bot={bot} className="size-10 rounded-xl" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{bot.name}</span>
              {purposes.get(botRefKey(bot)) && (
                <span className="mt-1 block truncate text-xs text-muted-foreground">
                  {purposes.get(botRefKey(bot))}
                </span>
              )}
            </span>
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
  onMessage,
  rooms,
  contacts,
  onRoom
}: {
  bot: Bot
  busy: boolean
  canMessage: boolean
  onMessage: () => void
  rooms: readonly BotGroup[]
  contacts: readonly Bot[]
  onRoom: (room: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const homes = useBotHomeWorkspaces(
    useMemo(() => [bot], [bot]),
    noGroups
  )
  const home = homes.find(
    (p) => p.id === bot.folderWorkspaceId && getRepoExecutionHostId(p) === bot.hostId
  )
  const [editing, setEditing] = useState(false)
  useEffect(() => {
    if (!home) {
      void useAppStore
        .getState()
        .fetchFolderWorkspaces({ runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(bot)) })
        .catch(console.error)
    }
  }, [bot, home])
  const hostName = useBotHostLabel(bot.hostId)
  const offline = useBotHostOffline(bot.hostId)
  const knownPurposes = useKnownBotPurposes()
  const liveDescription = useBotSoulDescription(home ? { bot, folderPath: home.folderPath } : null)
  const description = liveDescription ?? knownPurposes.get(botRefKey(bot))
  const shared = rooms.filter(
    (g) =>
      !g.archived && g.conversationKind !== 'direct' && g.members.some((m) => m.botId === bot.id)
  )
  return (
    <div className="messenger-contact-surface scrollbar-sleek min-h-0 flex-1 overflow-y-auto p-4 sm:p-8">
      <article className="mx-auto w-full max-w-2xl overflow-hidden rounded-xl border bg-background">
        <div className="room-profile-heading">
          <div className="flex items-center gap-4">
            <BotAvatar bot={bot} size="large" className="size-16 rounded-2xl text-xl" />
            <div className="min-w-0">
              <h2 className="break-words text-xl font-semibold tracking-tight">{bot.name}</h2>
              {description && (
                <p className="mt-1.5 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="messenger-primary" disabled={busy || !canMessage} onClick={onMessage}>
              <MessageCircle />
              {t('messenger.sendMessage', 'Send message')}
            </Button>
            <Button variant="outline" disabled={!home} onClick={() => setEditing(true)}>
              <SlidersHorizontal />
              {t('messenger.editProfile', 'Edit profile')}
            </Button>
          </div>
        </div>
        <section className="grid gap-4 border-t p-5 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <Cpu className="mt-0.5 size-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">
                {t('room.provider', 'Agent and model')}
              </p>
              <p className="mt-1 text-sm">
                {bot.agent}
                {bot.launch?.model && (
                  <span className="ml-2 font-mono text-xs">{bot.launch.model}</span>
                )}
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Monitor className="mt-0.5 size-4 text-muted-foreground" />
            <div>
              <p className="text-xs text-muted-foreground">{t('room.host', 'Execution host')}</p>
              <p className="mt-1 text-sm">
                {hostName ?? t('bots.groups.thisComputer', 'This computer')}
              </p>
            </div>
          </div>
          {(offline || bot.paused) && (
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <PauseCircle className="size-4" />
              {offline ? t('room.offline', 'Host offline') : t('room.paused', 'Paused')}
            </p>
          )}
        </section>
        {shared.length > 0 && (
          <section className="border-t p-3">
            <h3 className="px-2 py-1 text-xs font-semibold text-muted-foreground">
              {t('messenger.projectGroups', 'Groups in this project')}
            </h3>
            {shared.map((g) => (
              <button
                type="button"
                key={g.id}
                onClick={() => onRoom(g)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <ConversationAvatar
                  group={g}
                  members={contacts.filter((c) => g.members.some((m) => m.botId === c.id))}
                  className="size-8"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{g.name}</span>
                  {g.latest && (
                    <span className="block truncate text-xs text-muted-foreground">
                      {g.latest.authorName ?? t('bots.groups.you', 'You')} · {g.latest.text}
                    </span>
                  )}
                </span>
                {g.replyMode.kind === 'bot' && g.replyMode.botId === bot.id && (
                  <span className="text-xs text-muted-foreground">
                    {t('projectChats.lead', 'Lead contact')}
                  </span>
                )}
                <ChevronRight className="size-4 text-muted-foreground" />
              </button>
            ))}
          </section>
        )}
        {editing && home && (
          <Suspense fallback={null}>
            <RoleEditor
              home={{ bot, folderPath: home.folderPath }}
              name={bot.name}
              onClose={() => setEditing(false)}
              onMore={() => {
                setEditing(false)
                openBotSettingsPage(bot.id)
              }}
            />
          </Suspense>
        )}
      </article>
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
