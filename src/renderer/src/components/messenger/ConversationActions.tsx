import { agendaProgress } from '../../../../shared/bots/project-agenda'
import { agendaPhaseLabel } from '../../../../shared/bots/project-agenda-labels'
import { CalendarDays, ChevronRight, FolderTree, SquareTerminal } from 'lucide-react'
import { useContext } from 'react'
import { RoomNavigationContext } from './ConversationTabs'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { RoomAgenda } from '../../../../shared/bots/project-agenda'

export function RoomAgendaBanner({ entry }: { entry?: RoomAgenda }) {
  const nav = useContext(RoomNavigationContext)
  const t = useTranslate()
  const plan = entry?.agenda
  if (!entry || !plan || plan.phase === 'delivered' || !nav || nav.panel?.kind === 'agenda') {
    return null
  }
  const { assigned, reported, total } = agendaProgress(plan)
  return (
    <button
      className="flex items-center gap-2 border-b bg-muted/40 px-5 py-2 text-left text-xs hover:bg-accent"
      onClick={() => nav?.inspect({ kind: 'agenda', plan: entry.id })}
    >
      <CalendarDays className="size-4 text-callout-note" />
      <span className="min-w-0 truncate">
        <strong>{plan.title}</strong>
        {' · '}
        {plan.phase === 'working' && assigned[0]
          ? assigned[0].task
          : agendaPhaseLabel(t, plan.phase)}
      </span>
      <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">
        {t('agenda.receipts', '{{done}} / {{total}} reported', {
          done: reported,
          total
        })}
      </span>
      <ChevronRight className="size-3" />
    </button>
  )
}

export function RoomToolActions({ offline }: { offline: boolean }) {
  const nav = useContext(RoomNavigationContext)
  const t = useTranslate()
  return (
    <div className="flex items-center gap-1 px-4 pt-1">
      <Button
        variant="ghost-muted"
        size="xs"
        disabled={offline}
        onClick={() => nav?.openWorkspace('explorer')}
      >
        <FolderTree />
        {t('room.files', 'Files')}
      </Button>
      <Button
        variant="ghost-muted"
        size="xs"
        disabled={offline}
        onClick={() => nav?.openWorkspace('terminal')}
      >
        <SquareTerminal />
        {t('room.terminal', 'New terminal')}
      </Button>
    </div>
  )
}

export function AgendaMessageCard({ entry }: { entry: RoomAgenda }) {
  const t = useTranslate()
  const nav = useContext(RoomNavigationContext)
  const plan = entry.agenda
  return (
    <button
      type="button"
      className="my-1 w-full min-w-0 rounded-lg border bg-background p-3 text-left shadow-xs hover:bg-accent/40"
      onClick={() => nav?.inspect({ kind: 'agenda', plan: entry.id })}
    >
      <span className="mb-2 flex items-center gap-2 text-xs font-medium text-callout-note">
        <CalendarDays className="size-4" />
        {t('agenda.title', 'Agenda')}
        <ChevronRight className="ml-auto size-4" />
      </span>
      <strong className="block text-sm">{plan.title}</strong>
      {plan.summary && <span className="my-2 line-clamp-3 text-sm">{plan.summary}</span>}
      <span className="mt-2 grid gap-1 border-t pt-2">
        {plan.items.slice(0, 3).map((item) => (
          <span key={item.id} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="truncate">{item.task}</span>
            <span className="shrink-0 text-muted-foreground">{item.owner.name}</span>
          </span>
        ))}
      </span>
      <span className="mt-2 block text-xs text-muted-foreground">
        {t('agenda.receipts', '{{done}} / {{total}} reported', {
          done: plan.items.filter((i) => i.reported).length,
          total: plan.items.length
        })}
      </span>
    </button>
  )
}
