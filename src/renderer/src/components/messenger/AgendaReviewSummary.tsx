import { useState } from 'react'
import { ArrowUpRight, ChevronDown, ChevronRight, ShieldAlert, ShieldCheck } from 'lucide-react'
import type {
  ProjectAgenda,
  ProjectAgendaAdversarial,
  ReviewFinding
} from '../../../../shared/bots/project-agenda'
import {
  adversarialHeterogeneityLabel,
  adversarialLensLabel,
  adversarialVerdictLabel,
  reviewFindingSeverityLabel
} from '../../../../shared/bots/project-agenda-labels'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  formatMemberSignature,
  TechnicalMetaChip,
  type TechnicalMetaSignal
} from './TechnicalMetaChip'

const DOT_SIGNAL_CLASS: Record<TechnicalMetaSignal, string> = {
  neutral: 'bg-muted-foreground/50',
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

function verdictSignal(
  verdict: ProjectAgendaAdversarial['reviewers'][number]['verdict'],
  failed?: boolean
): TechnicalMetaSignal {
  if (failed || verdict === 'abstain') {
    return 'attention'
  }
  if (verdict === 'approve') {
    return 'pass'
  }
  if (verdict === 'request-changes') {
    return 'block'
  }
  return 'neutral'
}

function formatFindingLocation(finding: ReviewFinding): string | null {
  if (!finding.filePath) {
    return null
  }
  if (finding.lineStart === undefined) {
    return finding.filePath
  }
  if (finding.lineEnd !== undefined && finding.lineEnd > finding.lineStart) {
    return `${finding.filePath}:${finding.lineStart}-${finding.lineEnd}`
  }
  return `${finding.filePath}:${finding.lineStart}`
}

function FindingCard({
  finding,
  onJumpToLocation
}: {
  finding: ReviewFinding
  onJumpToLocation?: (filePath: string, lineStart?: number) => void
}) {
  const t = useTranslate()
  const location = formatFindingLocation(finding)
  const signal: TechnicalMetaSignal =
    finding.severity === 'blocking'
      ? 'block'
      : finding.severity === 'warning'
        ? 'attention'
        : 'neutral'

  return (
    <div className="space-y-1.5 rounded-lg border border-border bg-background p-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <span
            aria-hidden="true"
            className={cn('size-1.5 shrink-0 rounded-full', DOT_SIGNAL_CLASS[signal])}
          />
          {reviewFindingSeverityLabel(t, finding.severity)}
        </span>
        <span className="text-2xs text-muted-foreground">
          {adversarialLensLabel(t, finding.lens)}
        </span>
        {finding.itemNumber !== undefined && (
          <span className="font-mono text-2xs tabular-nums text-muted-foreground">
            #{finding.itemNumber}
          </span>
        )}
        {location && finding.filePath && (
          <button
            type="button"
            className="ml-auto inline-flex max-w-full items-center gap-0.5 truncate rounded-sm font-mono text-2xs tabular-nums text-foreground underline decoration-border underline-offset-2 hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title={location}
            onClick={() => onJumpToLocation?.(finding.filePath!, finding.lineStart)}
          >
            <span className="truncate">{location}</span>
            <ArrowUpRight className="size-3 shrink-0" />
          </button>
        )}
      </div>
      <p className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
        {finding.evidence}
      </p>
      {finding.requiredFix && (
        <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground">
          <strong className="font-medium text-foreground">
            {t('agenda.requiredFix', 'Required fix')}
          </strong>{' '}
          · {finding.requiredFix}
        </p>
      )}
    </div>
  )
}

export function AgendaReviewSummary({
  adversarial,
  phase,
  onJumpToLocation
}: {
  adversarial: ProjectAgendaAdversarial
  phase: ProjectAgenda['phase']
  onJumpToLocation?: (filePath: string, lineStart?: number) => void
}) {
  const t = useTranslate()
  const [optionalOpen, setOptionalOpen] = useState(false)

  if (!adversarial.enabled || adversarial.reviewers.length === 0) {
    return null
  }

  const blockingFindings = adversarial.findings.filter((f) => f.severity === 'blocking')
  const warningFindings = adversarial.findings.filter((f) => f.severity === 'warning')
  const nitFindings = adversarial.findings.filter((f) => f.severity === 'nit')
  const optionalFindings = [...warningFindings, ...nitFindings]
  const allHeterogeneous = adversarial.reviewers.every((r) => r.heterogeneous)
  const anyHeterogeneous = adversarial.reviewers.some((r) => r.heterogeneous)
  const allFailed =
    phase !== 'adversarial-review' &&
    adversarial.passIndex > 0 &&
    adversarial.reviewers.every((r) => r.failed)

  return (
    <section
      aria-label={t('agenda.adversarialReview', 'Adversarial review')}
      className="space-y-3 rounded-lg border border-border bg-card p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
          {blockingFindings.length > 0 || allFailed ? (
            <ShieldAlert className="size-3.5 text-muted-foreground" />
          ) : (
            <ShieldCheck className="size-3.5 text-muted-foreground" />
          )}
          <span>{t('agenda.adversarialReview', 'Adversarial review')}</span>
          {adversarial.passIndex > 0 && (
            <span className="font-mono text-2xs font-normal tabular-nums text-muted-foreground">
              #{adversarial.passIndex}
            </span>
          )}
        </div>
        <TechnicalMetaChip
          kind="signature"
          icon={null}
          copyable={false}
          signal={allHeterogeneous ? 'pass' : anyHeterogeneous ? 'pass' : 'attention'}
          value={adversarialHeterogeneityLabel(t, anyHeterogeneous)}
        />
      </div>

      {allFailed && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-md border border-border bg-muted/60 px-2.5 py-2 text-xs text-foreground"
        >
          <span
            aria-hidden="true"
            className="mt-1 size-1.5 shrink-0 rounded-full bg-signal-attention"
          />
          <span>
            {t(
              'agenda.allReviewersFailed',
              'All adversarial reviewers failed or abstained. No independent approval was recorded.'
            )}
          </span>
        </div>
      )}

      <div className="divide-y divide-border rounded-md border border-border bg-background">
        {adversarial.reviewers.map((reviewer) => {
          const signal = verdictSignal(reviewer.verdict, reviewer.failed)
          const signature = formatMemberSignature({
            agent: reviewer.agent,
            model: reviewer.model,
            access: t('agenda.readOnly', 'Read-only')
          })
          return (
            <div key={reviewer.reviewerId} className="space-y-1.5 px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span
                  aria-hidden="true"
                  className={cn('size-1.5 shrink-0 rounded-full', DOT_SIGNAL_CLASS[signal])}
                />
                <span className="font-medium text-foreground">
                  {adversarialLensLabel(t, reviewer.lens)}
                </span>
                <span className="text-muted-foreground">· {reviewer.member.name}</span>
                <span className="ml-auto font-mono text-2xs tabular-nums text-muted-foreground">
                  {adversarialVerdictLabel(t, reviewer.verdict)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <TechnicalMetaChip kind="signature" copyable={false} value={signature} />
                <TechnicalMetaChip
                  kind="signature"
                  icon={null}
                  copyable={false}
                  signal={reviewer.heterogeneous ? 'pass' : 'attention'}
                  value={adversarialHeterogeneityLabel(t, reviewer.heterogeneous)}
                />
              </div>
              {reviewer.note && (
                <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                  {reviewer.note}
                </p>
              )}
            </div>
          )
        })}
      </div>

      {blockingFindings.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-foreground">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-signal-block" />
            <span>{t('agenda.blockingFindings', 'Blocking findings')}</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {blockingFindings.length}
            </span>
          </div>
          <div className="space-y-2">
            {blockingFindings.map((finding) => (
              <FindingCard key={finding.id} finding={finding} onJumpToLocation={onJumpToLocation} />
            ))}
          </div>
        </div>
      )}

      {optionalFindings.length > 0 && (
        <Collapsible open={optionalOpen} onOpenChange={setOptionalOpen}>
          <CollapsibleTrigger variant="summary">
            <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {optionalOpen ? (
                <ChevronDown className="size-3.5 shrink-0" />
              ) : (
                <ChevronRight className="size-3.5 shrink-0" />
              )}
              <span>{t('agenda.optionalImprovements', 'Optional improvements')}</span>
              <span className="font-mono text-2xs tabular-nums">({optionalFindings.length})</span>
            </span>
            <span className="font-mono text-2xs tabular-nums text-muted-foreground">
              {warningFindings.length}W · {nitFindings.length}N
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent animation="fade">
            <div className="mt-2 space-y-2">
              {optionalFindings.map((finding) => (
                <FindingCard
                  key={finding.id}
                  finding={finding}
                  onJumpToLocation={onJumpToLocation}
                />
              ))}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
    </section>
  )
}
