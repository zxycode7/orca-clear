import { useContext, createContext } from 'react'
import { CalendarDays, ListChecks, MessageCircle, Files } from 'lucide-react'
import type { ConversationInspectorPage } from './conversation-inspector-context'
import { useTranslate } from '@/i18n/use-translate'

export type RoomNavigation = {
  workspace: boolean
  panel: ConversationInspectorPage | null
  inspect: (page: ConversationInspectorPage | null) => void
  includeWorkspace: (id: string) => void
  openWorkspace: (tool?: 'explorer' | 'terminal') => void
}
export const RoomNavigationContext = createContext<RoomNavigation | null>(null)

export function ConversationTabs({ runCount, agenda }: { runCount?: number; agenda?: boolean }) {
  const nav = useContext(RoomNavigationContext)
  const t = useTranslate()
  if (!nav) {
    return null
  }
  const section = nav.workspace ? 'workspace' : (nav.panel?.kind ?? 'messages')
  const tabs = [
    {
      id: 'messages',
      label: t('messenger.messages', 'Messages'),
      icon: MessageCircle,
      select: () => nav.inspect(null)
    },
    {
      id: 'activity',
      label: t('room.progress', 'Progress'),
      icon: ListChecks,
      select: () => nav.inspect({ kind: 'activity' })
    },
    {
      id: 'library',
      label: t('room.library', 'Shared items'),
      icon: Files,
      select: () => nav.inspect({ kind: 'library' })
    },
    ...(agenda
      ? [
          {
            id: 'agenda',
            label: t('agenda.title', 'Agenda'),
            icon: CalendarDays,
            select: () => nav.inspect({ kind: 'agenda' })
          }
        ]
      : [])
  ]
  return (
    <nav className="messenger-room-tabs" aria-label={t('room.views', 'Conversation views')}>
      {tabs.map(({ id, label, icon: Icon, select }) => (
        <button
          key={id}
          type="button"
          onClick={select}
          onKeyDown={(event) => {
            const siblings = Array.from(
              event.currentTarget.parentElement?.querySelectorAll('button') ?? []
            )
            const index = siblings.indexOf(event.currentTarget)
            const next =
              event.key === 'Home'
                ? siblings[0]
                : event.key === 'End'
                  ? siblings.at(-1)
                  : event.key === 'ArrowRight'
                    ? siblings[(index + 1) % siblings.length]
                    : event.key === 'ArrowLeft'
                      ? siblings[(index + siblings.length - 1) % siblings.length]
                      : undefined
            if (next) {
              event.preventDefault()
              next.focus()
            }
          }}
          aria-current={
            section === id || (id === 'messages' && (section === 'commit' || section === 'patch'))
              ? 'page'
              : undefined
          }
        >
          <Icon aria-hidden="true" />
          {label}
          {id === 'activity' && !!runCount && <span className="room-tab-count">{runCount}</span>}
        </button>
      ))}
    </nav>
  )
}
