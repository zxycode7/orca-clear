import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { EvidenceGateEntry } from '../../../../shared/bots/evidence-bundle'
import { formatGateDuration } from './TechnicalMetaChip'

function gateDotClass(status: EvidenceGateEntry['status']): string {
  if (status === 'passed') {
    return 'bg-signal-pass'
  }
  if (status === 'failed' || status === 'timed-out') {
    return 'bg-signal-block'
  }
  return 'bg-muted-foreground/45'
}

export function EvidenceGateMatrix({
  gates,
  onOpenGateLog
}: {
  gates: readonly EvidenceGateEntry[]
  onOpenGateLog?: (gate: EvidenceGateEntry) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const passedCount = gates.filter((gate) => gate.status === 'passed').length

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })

  return (
    <section className="space-y-2" aria-label={t('evidence.gateMatrix', 'Verification gates')}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('evidence.gateMatrix', 'Verification gates')}
        </h4>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {passedCount}/{gates.length}
        </span>
      </div>

      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {gates.length === 0 ? (
          <p className="px-3 py-2.5 text-xs text-muted-foreground">
            {t('evidence.noGates', 'No verification gates recorded for this delivery.')}
          </p>
        ) : (
          gates.map((gate) => {
            const key = `${gate.itemNumber}:${gate.gateId ?? gate.gateLabel}:${gate.status}:${gate.durationMs}`
            const expandable = Boolean(gate.summary || gate.logArtifactPath)
            const open = expanded.has(key)
            return (
              <div key={key}>
                <button
                  type="button"
                  disabled={!expandable}
                  aria-expanded={expandable ? open : undefined}
                  onClick={() => expandable && toggle(key)}
                  className={cn(
                    'flex w-full items-center gap-2 px-3 py-2 text-left text-xs',
                    expandable
                      ? 'cursor-pointer hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
                      : 'cursor-default'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="grid size-3.5 shrink-0 place-items-center text-muted-foreground"
                  >
                    {expandable ? (
                      open ? (
                        <ChevronDown className="size-3.5" />
                      ) : (
                        <ChevronRight className="size-3.5" />
                      )
                    ) : null}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn('size-1.5 shrink-0 rounded-full', gateDotClass(gate.status))}
                  />
                  <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                    #{gate.itemNumber}
                  </span>
                  <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                    {gate.gateLabel}
                  </span>
                  {gate.required === false && (
                    <span className="shrink-0 text-3xs text-muted-foreground">
                      {t('evidence.optional', 'optional')}
                    </span>
                  )}
                  {gate.exitCode !== undefined && gate.exitCode !== 0 && (
                    <span className="shrink-0 font-mono text-2xs tabular-nums text-signal-block">
                      exit {gate.exitCode}
                    </span>
                  )}
                  <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                    {formatGateDuration(gate.durationMs)}
                  </span>
                </button>
                {open && expandable && (
                  <div className="space-y-1.5 border-t border-border bg-muted/35 px-3 py-2 font-mono text-2xs text-muted-foreground">
                    {gate.summary && (
                      <pre className="scrollbar-sleek max-h-36 overflow-auto whitespace-pre-wrap break-words text-foreground/90">
                        {gate.summary}
                      </pre>
                    )}
                    {gate.logArtifactPath && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate">{gate.logArtifactPath}</span>
                        {onOpenGateLog && (
                          <Button
                            type="button"
                            variant="link-quiet"
                            size="inlineText"
                            onClick={() => onOpenGateLog(gate)}
                          >
                            {t('evidence.openLog', 'Open log')}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>
    </section>
  )
}
