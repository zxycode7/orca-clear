import { CalendarDays } from 'lucide-react'
import type { ProjectAgenda } from '../../../../shared/bots/project-agenda'
import {
  agendaDecisionLabel,
  agendaPhaseLabel
} from '../../../../shared/bots/project-agenda-labels'
import { Progress } from '@/components/ui/progress'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { TechnicalMetaSignal } from './TechnicalMetaChip'

const PHASE_SIGNAL: Record<ProjectAgenda['phase'], TechnicalMetaSignal> = {
  draft: 'neutral',
  working: 'neutral',
  'adversarial-review': 'attention',
  review: 'neutral',
  delivered: 'pass',
  decision: 'attention'
}

const DOT_CLASS: Record<TechnicalMetaSignal, string> = {
  neutral: 'bg-muted-foreground/50',
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

export function AgendaHeaderCard({
  plan,
  reported,
  total
}: {
  plan: ProjectAgenda
  reported: number
  total: number
}) {
  const t = useTranslate()
  const status = agendaPhaseLabel(t, plan.phase)
  const signal = PHASE_SIGNAL[plan.phase]

  return (
    <div className="room-agenda-heading space-y-2">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <span
          aria-hidden="true"
          className={cn('size-1.5 shrink-0 rounded-full', DOT_CLASS[signal])}
        />
        <CalendarDays className="size-3.5 shrink-0" />
        <span className="text-foreground">{status}</span>
        {plan.turnsUsed !== undefined && plan.turnsUsed > 0 && (
          <span className="ml-auto font-mono text-2xs tabular-nums text-muted-foreground">
            {t('agenda.turnsUsed', '{{count}} turns', { count: plan.turnsUsed })}
          </span>
        )}
      </div>
      <h4 className="text-base font-semibold tracking-tight text-foreground">{plan.title}</h4>
      {plan.summary && (
        <p className="text-xs leading-relaxed text-muted-foreground">{plan.summary}</p>
      )}
      <div className="flex justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('messenger.lead', 'Led by {{name}}', { name: plan.lead.name })}</span>
        <span className="font-mono tabular-nums">
          {t('agenda.receipts', '{{done}} / {{total}} reported', {
            done: reported,
            total
          })}
        </span>
      </div>
      <Progress value={(100 * reported) / Math.max(1, total)} aria-label={status} />
      {plan.decisionReason && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-border bg-muted/50 px-2.5 py-2 text-xs text-foreground"
        >
          <span
            aria-hidden="true"
            className="mt-1 size-1.5 shrink-0 rounded-full bg-signal-attention"
          />
          <span>{agendaDecisionLabel(t, plan.decisionReason)}</span>
        </div>
      )}
    </div>
  )
}
