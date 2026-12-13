import { ArrowUpRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { EvidenceRiskFile, EvidenceRiskReason } from '../../../../shared/bots/evidence-bundle'
import { SIGNAL_DOT_CLASS } from './EvidenceSummaryCard'
import type { TechnicalMetaSignal } from './TechnicalMetaChip'

const RISK_REASON_LABEL: Record<EvidenceRiskReason, string> = {
  'schema-change': 'Schema',
  'auth-or-security': 'Auth & security',
  'public-api': 'Public API',
  'large-rewrite': 'Large rewrite',
  'deleted-file': 'Deleted file'
}

const RISK_REASON_SIGNAL: Partial<
  Record<EvidenceRiskReason, Exclude<TechnicalMetaSignal, 'neutral'>>
> = {
  'auth-or-security': 'block',
  'deleted-file': 'block',
  'schema-change': 'attention'
}

export function EvidenceRiskSpotlight({
  files,
  onOpenRiskFile
}: {
  files: readonly EvidenceRiskFile[]
  onOpenRiskFile?: (file: EvidenceRiskFile) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (files.length === 0) {
    return null
  }

  return (
    <section className="space-y-2" aria-label={t('evidence.riskSpotlight', 'Risk spotlight')}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('evidence.riskSpotlight', 'Risk spotlight')}
        </h4>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {files.length}
        </span>
      </div>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {files.map((file) => (
          <button
            key={file.path}
            type="button"
            onClick={() => onOpenRiskFile?.(file)}
            className="group flex w-full cursor-pointer flex-col gap-1.5 px-3 py-2 text-left hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <div className="flex w-full items-center justify-between gap-2">
              <span
                className="min-w-0 flex-1 truncate font-mono text-xs text-foreground"
                title={file.path}
              >
                {file.path}
              </span>
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-2xs tabular-nums">
                {(file.additions > 0 || file.deletions === 0) && (
                  <span className="text-[color:var(--git-decoration-added)]">
                    +{file.additions}
                  </span>
                )}
                {file.deletions > 0 && (
                  <span className="text-[color:var(--git-decoration-deleted)]">
                    -{file.deletions}
                  </span>
                )}
                <ArrowUpRight
                  aria-hidden="true"
                  className="size-3 text-muted-foreground group-hover:text-foreground"
                />
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {file.reasons.map((reason) => {
                const reasonSignal = RISK_REASON_SIGNAL[reason]
                return (
                  <span
                    key={reason}
                    className="inline-flex items-center gap-1 rounded border border-border bg-muted/50 px-1.5 py-0.5 text-3xs font-medium text-muted-foreground"
                  >
                    {reasonSignal && (
                      <span
                        aria-hidden="true"
                        className={cn('size-1.5 rounded-full', SIGNAL_DOT_CLASS[reasonSignal])}
                      />
                    )}
                    {RISK_REASON_LABEL[reason]}
                  </span>
                )
              })}
            </div>
          </button>
        ))}
      </div>
    </section>
  )
}
