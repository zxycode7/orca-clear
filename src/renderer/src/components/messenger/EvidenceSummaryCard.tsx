import { useContext } from 'react'
import { ArrowUpRight, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  computeEvidenceVerdict,
  type EvidenceBundle,
  type EvidenceVerdict
} from '../../../../shared/bots/evidence-bundle'
import { TechnicalMetaChip, type TechnicalMetaSignal } from './TechnicalMetaChip'
import { ConversationInspectorContext } from './conversation-inspector-context'

export const VERDICT_SIGNAL: Record<EvidenceVerdict, Exclude<TechnicalMetaSignal, 'neutral'>> = {
  'ready-to-accept': 'pass',
  'needs-attention': 'attention',
  blocked: 'block'
}

export const SIGNAL_DOT_CLASS: Record<Exclude<TechnicalMetaSignal, 'neutral'>, string> = {
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

export function resolveBundleVerdict(bundle: EvidenceBundle): EvidenceVerdict {
  const computed = computeEvidenceVerdict(bundle.gateMatrix, bundle.adversarialSummary)
  if (computed === 'blocked' || bundle.verdict === 'blocked') {
    return 'blocked'
  }
  if (computed === 'needs-attention' || bundle.verdict === 'needs-attention') {
    return 'needs-attention'
  }
  return 'ready-to-accept'
}

export function evidenceVerdictLabel(
  t: ReturnType<typeof useTranslate>,
  verdict: EvidenceVerdict
): string {
  switch (verdict) {
    case 'ready-to-accept':
      return t('evidence.verdict.ready', 'Ready to accept')
    case 'needs-attention':
      return t('evidence.verdict.attention', 'Needs attention')
    case 'blocked':
      return t('evidence.verdict.blocked', 'Blocked')
  }
}

export function summarizeAdversarialEntries(bundle: EvidenceBundle): {
  total: number
  approved: number
  blocking: number
  warnings: number
  heterogeneous: boolean
  signal: Exclude<TechnicalMetaSignal, 'neutral'>
} | null {
  const entries = bundle.adversarialSummary
  if (!entries || entries.length === 0) {
    return null
  }
  let approved = 0
  let blocking = 0
  let warnings = 0
  let heterogeneous = false
  let hasRequestChanges = false
  let hasAbstain = false

  for (const entry of entries) {
    if (entry.verdict === 'approve') {
      approved += 1
    } else if (entry.verdict === 'request-changes') {
      hasRequestChanges = true
    } else {
      hasAbstain = true
    }
    blocking += entry.blockingCount
    warnings += entry.warningCount
    if (entry.heterogeneous) {
      heterogeneous = true
    }
  }

  const signal: Exclude<TechnicalMetaSignal, 'neutral'> =
    blocking > 0 || hasRequestChanges ? 'block' : warnings > 0 || hasAbstain ? 'attention' : 'pass'

  return { total: entries.length, approved, blocking, warnings, heterogeneous, signal }
}

export type EvidenceSummaryCardProps = {
  bundle: EvidenceBundle
  title?: string
  onOpenReview?: (bundle: EvidenceBundle) => void
  className?: string
}

export function EvidenceSummaryCard({
  bundle,
  title,
  onOpenReview,
  className
}: EvidenceSummaryCardProps): React.JSX.Element {
  const t = useTranslate()
  const inspect = useContext(ConversationInspectorContext)

  const verdict = resolveBundleVerdict(bundle)
  const signal = VERDICT_SIGNAL[verdict]
  const totalGates = bundle.gateMatrix.length
  const passedGates = bundle.gateMatrix.filter((gate) => gate.status === 'passed').length
  const failedGates = bundle.gateMatrix.filter(
    (gate) => gate.status === 'failed' || gate.status === 'timed-out'
  ).length
  const gateSignal: TechnicalMetaSignal =
    totalGates === 0
      ? 'attention'
      : failedGates > 0
        ? 'block'
        : passedGates === totalGates
          ? 'pass'
          : 'attention'

  const adversarial = summarizeAdversarialEntries(bundle)
  const handleReview = () => {
    if (onOpenReview) {
      onOpenReview(bundle)
      return
    }
    inspect?.({ kind: 'evidence', bundle })
  }

  const adversarialLabel = adversarial
    ? adversarial.blocking > 0
      ? t('evidence.adversarial.blockingShort', '{{count}} blocking', {
          count: adversarial.blocking
        })
      : adversarial.warnings > 0
        ? t('evidence.adversarial.warningShort', '{{count}} warning', {
            count: adversarial.warnings
          })
        : adversarial.heterogeneous
          ? t('evidence.adversarial.crossModelRatio', 'Cross-model {{approved}}/{{total}}', {
              approved: adversarial.approved,
              total: adversarial.total
            })
          : t('evidence.adversarial.ratio', 'Review {{approved}}/{{total}}', {
              approved: adversarial.approved,
              total: adversarial.total
            })
    : null

  return (
    <section
      data-slot="evidence-summary-card"
      data-verdict={verdict}
      aria-label={t('evidence.summaryCardLabel', 'Verification evidence summary')}
      className={cn(
        'w-full max-w-[34rem] rounded-xl border border-border bg-card text-card-foreground shadow-xs',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3.5 py-2.5">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn('size-2 shrink-0 rounded-full', SIGNAL_DOT_CLASS[signal])}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="truncate text-sm font-semibold tracking-[-0.015em] text-foreground">
                {title ?? evidenceVerdictLabel(t, verdict)}
              </span>
              {title && (
                <span className="text-2xs font-medium text-muted-foreground">
                  {evidenceVerdictLabel(t, verdict)}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 font-mono text-2xs tabular-nums text-muted-foreground">
              <span>
                {bundle.changeStats.filesChanged === 1
                  ? t('evidence.stats.oneFile', '1 file')
                  : t('evidence.stats.files', '{{count}} files', {
                      count: bundle.changeStats.filesChanged
                    })}
              </span>
              <span className="text-[color:var(--git-decoration-added)]">
                +{bundle.changeStats.additions}
              </span>
              <span className="text-[color:var(--git-decoration-deleted)]">
                -{bundle.changeStats.deletions}
              </span>
              {bundle.visualProofs.length > 0 && (
                <span>
                  {t('evidence.stats.visuals', '{{count}} visual', {
                    count: bundle.visualProofs.length
                  })}
                </span>
              )}
            </div>
          </div>
        </div>

        <Button
          type="button"
          variant="messenger-primary"
          size="xs"
          className="shrink-0"
          onClick={handleReview}
        >
          {t('evidence.reviewAction', '30s Review')}
          <ArrowUpRight aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 border-t border-border bg-muted/35 px-3.5 py-2">
        <TechnicalMetaChip
          kind="duration"
          copyable={false}
          icon={null}
          signal={gateSignal}
          value={`${passedGates}/${totalGates}`}
          label={t('evidence.gatesRatio', 'Gates {{passed}}/{{total}}', {
            passed: passedGates,
            total: totalGates
          })}
        />

        {adversarial && adversarialLabel && (
          <TechnicalMetaChip
            kind="signature"
            copyable={false}
            icon={<ShieldCheck aria-hidden="true" className="size-3 shrink-0" />}
            signal={adversarial.signal}
            value={adversarialLabel}
          />
        )}

        {bundle.commitSha && (
          <TechnicalMetaChip kind="commit" value={bundle.commitSha} detail={bundle.commitSha} />
        )}

        {bundle.branch && (
          <TechnicalMetaChip
            kind={bundle.workspaceKind === 'folder' ? 'workspace' : 'branch'}
            value={bundle.branch}
            className="max-w-40"
          />
        )}
      </div>
    </section>
  )
}
