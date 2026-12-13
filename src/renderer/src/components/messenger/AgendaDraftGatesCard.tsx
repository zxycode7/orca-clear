import { Trash2 } from 'lucide-react'
import type { ProjectAgenda } from '../../../../shared/bots/project-agenda'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { gateKey, type DraftAgendaApprovalState } from './agenda-draft-state'

export function AgendaDraftGatesCard({
  plan,
  state,
  onChange
}: {
  plan: ProjectAgenda
  state: DraftAgendaApprovalState
  onChange: (next: DraftAgendaApprovalState) => void
}) {
  const t = useTranslate()
  const gateRows = plan.items.flatMap((item, index) => {
    const itemNumber = index + 1
    return (item.gates ?? [])
      .filter((gate) => !state.removedGates[gateKey(itemNumber, gate.id)])
      .map((gate) => ({ itemNumber, gate }))
  })

  if (gateRows.length === 0) {
    return null
  }

  return (
    <section
      aria-label={t('agenda.frozenGatesReview', 'Verification gates to freeze')}
      className="space-y-2 rounded-lg border border-border bg-card p-3"
    >
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
          <span>{t('agenda.frozenGatesReview', 'Verification gates to freeze')}</span>
          <span className="font-mono text-2xs font-normal tabular-nums text-muted-foreground">
            {gateRows.length}
          </span>
        </div>
        <p className="text-2xs text-muted-foreground">
          {t(
            'agenda.frozenGatesCaption',
            'Review commands before confirming. Frozen gates cannot be edited by executors.'
          )}
        </p>
      </div>
      <div className="space-y-1.5">
        {gateRows.map(({ itemNumber, gate }) => {
          const key = gateKey(itemNumber, gate.id)
          const enabled = !state.disabledGates[key]
          return (
            <div
              key={key}
              className="flex items-start gap-2 rounded-md border border-border bg-background p-2 text-xs"
            >
              <Checkbox
                size="sm"
                checked={enabled}
                aria-label={t('agenda.toggleGate', 'Enable gate {{label}}', { label: gate.label })}
                onCheckedChange={(checked) =>
                  onChange({
                    ...state,
                    disabledGates: { ...state.disabledGates, [key]: checked !== true }
                  })
                }
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    #{itemNumber}
                  </span>
                  <span
                    className={
                      enabled ? 'font-medium text-foreground' : 'text-muted-foreground line-through'
                    }
                  >
                    {gate.label}
                  </span>
                  <span className="font-mono text-3xs text-muted-foreground">{gate.kind}</span>
                </div>
                {(gate.command || gate.targetPath) && (
                  <code className="block break-all rounded-sm bg-muted/60 px-1.5 py-1 font-mono text-2xs text-foreground">
                    {gate.command ?? gate.targetPath}
                  </code>
                )}
              </div>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t('agenda.removeGate', 'Remove gate {{label}}', { label: gate.label })}
                onClick={() =>
                  onChange({
                    ...state,
                    removedGates: { ...state.removedGates, [key]: true }
                  })
                }
              >
                <Trash2 />
              </Button>
            </div>
          )
        })}
      </div>
    </section>
  )
}
