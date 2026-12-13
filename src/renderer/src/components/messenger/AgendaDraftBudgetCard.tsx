import { useState } from 'react'
import { ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { DraftAgendaApprovalState } from './agenda-draft-state'

export function AgendaDraftBudgetCard({
  state,
  onChange
}: {
  state: DraftAgendaApprovalState
  onChange: (next: DraftAgendaApprovalState) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)

  return (
    <div className="rounded-lg border border-border bg-card">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger variant="summary">
          <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            {open ? (
              <ChevronDown className="size-3.5 shrink-0" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0" />
            )}
            <SlidersHorizontal className="size-3 text-muted-foreground" />
            <span>{t('agenda.budgetControls', 'Execution budget')}</span>
          </span>
          <span className="font-mono text-2xs tabular-nums text-muted-foreground">
            {t('agenda.budgetSummary', 'Repair {{repairs}} · Retries {{retries}}', {
              repairs: state.maxAutoRepairRounds,
              retries: state.maxItemGateRetries
            })}
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent animation="fade">
          <div className="grid grid-cols-2 gap-2 border-t border-border p-3 text-2xs">
            <label className="space-y-1 text-muted-foreground">
              <span>{t('agenda.maxRepairRounds', 'Repair rounds (0–5)')}</span>
              <Input
                type="number"
                min={0}
                max={5}
                value={state.maxAutoRepairRounds}
                onChange={(e) =>
                  onChange({
                    ...state,
                    maxAutoRepairRounds: Math.max(0, Math.min(5, Number(e.target.value) || 0))
                  })
                }
              />
            </label>
            <label className="space-y-1 text-muted-foreground">
              <span>{t('agenda.maxGateRetries', 'Gate retries (0–5)')}</span>
              <Input
                type="number"
                min={0}
                max={5}
                value={state.maxItemGateRetries}
                onChange={(e) =>
                  onChange({
                    ...state,
                    maxItemGateRetries: Math.max(0, Math.min(5, Number(e.target.value) || 0))
                  })
                }
              />
            </label>
            <label className="space-y-1 text-muted-foreground">
              <span>{t('agenda.maxTotalTurns', 'Max total turns')}</span>
              <Input
                type="number"
                min={1}
                max={256}
                placeholder={t('agenda.unlimited', 'Unlimited')}
                value={state.maxTotalTurns}
                onChange={(e) => onChange({ ...state, maxTotalTurns: e.target.value })}
              />
            </label>
            <label className="space-y-1 text-muted-foreground">
              <span>{t('agenda.maxDurationMinutes', 'Max duration (min)')}</span>
              <Input
                type="number"
                min={1}
                max={1440}
                placeholder={t('agenda.unlimited', 'Unlimited')}
                value={state.maxDurationMinutes}
                onChange={(e) => onChange({ ...state, maxDurationMinutes: e.target.value })}
              />
            </label>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
