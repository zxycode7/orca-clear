import { useEffect, useRef, useState } from 'react'
import { Download, GitMerge, RotateCcw, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  EvidenceAdversarialEntry,
  EvidenceBundle,
  EvidenceGateEntry,
  EvidenceRiskFile
} from '../../../../shared/bots/evidence-bundle'
import { EvidenceGateMatrix } from './EvidenceGateMatrix'
import { EvidenceRiskSpotlight } from './EvidenceRiskSpotlight'
import {
  SIGNAL_DOT_CLASS,
  VERDICT_SIGNAL,
  evidenceVerdictLabel,
  resolveBundleVerdict
} from './EvidenceSummaryCard'
import { EvidenceVisualProofSection } from './EvidenceVisualProof'
import {
  TechnicalMetaChip,
  formatMemberSignature,
  type TechnicalMetaSignal
} from './TechnicalMetaChip'

const DEFER_SPINNER_MS = 200

function adversarialSignal(
  entry: EvidenceAdversarialEntry
): Exclude<TechnicalMetaSignal, 'neutral'> {
  if (entry.blockingCount > 0 || entry.verdict === 'request-changes') {
    return 'block'
  }
  if (entry.warningCount > 0 || entry.verdict === 'abstain') {
    return 'attention'
  }
  return 'pass'
}

export type EvidenceBundleViewProps = {
  bundle: EvidenceBundle
  targetBranch?: string
  onAccept?: (bundle: EvidenceBundle) => void | Promise<void>
  onExportHtml?: (bundle: EvidenceBundle) => void | Promise<void>
  onRequestRework?: (bundle: EvidenceBundle) => void | Promise<void>
  onOpenRiskFile?: (file: EvidenceRiskFile) => void
  onOpenGateLog?: (gate: EvidenceGateEntry) => void
  resolveProofSrc?: (artifactPath: string) => string | null
  className?: string
}

export function EvidenceBundleView({
  bundle,
  targetBranch,
  onAccept,
  onExportHtml,
  onRequestRework,
  onOpenRiskFile,
  onOpenGateLog,
  resolveProofSrc,
  className
}: EvidenceBundleViewProps): React.JSX.Element {
  const t = useTranslate()
  const [busyAction, setBusyAction] = useState<'accept' | 'export' | 'rework' | null>(null)
  const [showSpinner, setShowSpinner] = useState(false)
  const spinnerTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (spinnerTimer.current !== null) {
        clearTimeout(spinnerTimer.current)
      }
    }
  }, [])

  const runAction = async (
    kind: 'accept' | 'export' | 'rework',
    handler?: (b: EvidenceBundle) => void | Promise<void>
  ) => {
    if (!handler || busyAction !== null) {
      return
    }
    setBusyAction(kind)
    spinnerTimer.current = setTimeout(() => setShowSpinner(true), DEFER_SPINNER_MS)
    try {
      await handler(bundle)
    } finally {
      if (spinnerTimer.current !== null) {
        clearTimeout(spinnerTimer.current)
        spinnerTimer.current = null
      }
      setShowSpinner(false)
      setBusyAction(null)
    }
  }

  const verdict = resolveBundleVerdict(bundle)
  const signal = VERDICT_SIGNAL[verdict]
  const isBlocked = verdict === 'blocked'
  const failedRequiredCount = bundle.gateMatrix.filter(
    (g) => g.required !== false && (g.status === 'failed' || g.status === 'timed-out')
  ).length
  const blockingFindings = (bundle.adversarialSummary ?? []).reduce(
    (sum, entry) =>
      sum +
      entry.blockingCount +
      (entry.verdict === 'request-changes' && entry.blockingCount === 0 ? 1 : 0),
    0
  )
  const passedGates = bundle.gateMatrix.filter((gate) => gate.status === 'passed').length
  const primaryLabel =
    bundle.workspaceKind === 'git'
      ? targetBranch
        ? t('evidence.mergeToBranch', 'Merge to {{branch}}', { branch: targetBranch })
        : t('evidence.mergeToTarget', 'Merge to target')
      : t('evidence.applyToFolder', 'Apply to folder')

  return (
    <div
      data-slot="evidence-bundle-view"
      data-verdict={verdict}
      className={cn(
        'scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4',
        className
      )}
    >
      <section
        className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs"
        aria-label={t('evidence.executiveStrip', 'Delivery verdict')}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 rounded-full', SIGNAL_DOT_CLASS[signal])}
            />
            <h3 className="text-sm font-semibold tracking-[-0.02em] text-foreground">
              {evidenceVerdictLabel(t, verdict)}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {bundle.commitSha && (
              <TechnicalMetaChip kind="commit" value={bundle.commitSha} detail={bundle.commitSha} />
            )}
            {bundle.branch && (
              <TechnicalMetaChip
                kind={bundle.workspaceKind === 'folder' ? 'workspace' : 'branch'}
                value={bundle.branch}
                className="max-w-44"
              />
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
          <span>
            {t('evidence.stats.files', '{{count}} files', {
              count: bundle.changeStats.filesChanged
            })}
          </span>
          <span className="text-[color:var(--git-decoration-added)]">
            +{bundle.changeStats.additions}
          </span>
          <span className="text-[color:var(--git-decoration-deleted)]">
            -{bundle.changeStats.deletions}
          </span>
          <span>·</span>
          <span>
            {t('evidence.gatesSummary', '{{passed}}/{{total}} gates passed', {
              passed: passedGates,
              total: bundle.gateMatrix.length
            })}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <Button
            type="button"
            variant="messenger-primary"
            size="sm"
            disabled={isBlocked || busyAction !== null}
            onClick={() => void runAction('accept', onAccept)}
          >
            {busyAction === 'accept' && showSpinner ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <GitMerge aria-hidden="true" />
            )}
            {primaryLabel}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => void runAction('export', onExportHtml)}
          >
            {busyAction === 'export' && showSpinner ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <Download aria-hidden="true" />
            )}
            {t('evidence.exportHtml', 'Export offline HTML')}
          </Button>
          <Button
            type="button"
            variant="ghost-muted"
            size="sm"
            disabled={busyAction !== null}
            onClick={() => void runAction('rework', onRequestRework)}
          >
            <RotateCcw aria-hidden="true" />
            {t('evidence.requestRework', 'Request rework')}
          </Button>
        </div>

        {isBlocked && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-md border border-border bg-muted/45 px-2.5 py-1.5 text-xs text-foreground"
          >
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-signal-block" />
            <span>
              {t('evidence.blockedReason', 'Acceptance disabled until blockers are resolved')}
              {failedRequiredCount > 0 ? ` · ${failedRequiredCount} required gate failed` : ''}
              {blockingFindings > 0 ? ` · ${blockingFindings} blocking finding` : ''}
            </span>
          </p>
        )}
      </section>

      <EvidenceGateMatrix gates={bundle.gateMatrix} onOpenGateLog={onOpenGateLog} />

      {bundle.adversarialSummary && bundle.adversarialSummary.length > 0 && (
        <section
          className="space-y-2"
          aria-label={t('evidence.adversarial.heading', 'Adversarial review')}
        >
          <h4 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('evidence.adversarial.heading', 'Adversarial review')}
          </h4>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {bundle.adversarialSummary.map((entry) => (
              <div
                key={`${entry.reviewerName}-${entry.lens}-${entry.agent}-${entry.model ?? ''}`}
                className="flex items-center justify-between gap-3 px-3 py-2 text-xs"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      SIGNAL_DOT_CLASS[adversarialSignal(entry)]
                    )}
                  />
                  <span className="shrink-0 font-medium text-foreground">{entry.reviewerName}</span>
                  <TechnicalMetaChip
                    kind="signature"
                    copyable={false}
                    className="shrink-0"
                    value={formatMemberSignature({ agent: entry.agent, model: entry.model })}
                  />
                  <span className="min-w-0 truncate text-muted-foreground">{entry.lens}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <TechnicalMetaChip
                    kind="signature"
                    copyable={false}
                    icon={<ShieldCheck aria-hidden="true" className="size-3 shrink-0" />}
                    signal={entry.heterogeneous ? 'pass' : 'attention'}
                    value={
                      entry.heterogeneous
                        ? t('evidence.crossModel', 'Cross-model')
                        : t('evidence.sameFamily', 'Same-family')
                    }
                  />
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {entry.blockingCount} blocking · {entry.warningCount} warning
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <EvidenceRiskSpotlight files={bundle.riskSpotlight} onOpenRiskFile={onOpenRiskFile} />

      {bundle.visualProofs.length > 0 && (
        <EvidenceVisualProofSection proofs={bundle.visualProofs} resolveSrc={resolveProofSrc} />
      )}
    </div>
  )
}
