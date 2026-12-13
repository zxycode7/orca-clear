import { AlertTriangle, Terminal } from 'lucide-react'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  TeamPackGateApprovalStatus,
  TeamPackGateReviewItem
} from '../../../../shared/bots/team-pack-rpc-contracts'
import { TechnicalMetaChip, type TechnicalMetaSignal } from './TechnicalMetaChip'

const GATE_STATUS_META: Readonly<
  Record<TeamPackGateApprovalStatus, { signal: TechnicalMetaSignal; key: string; fallback: string }>
> = {
  approved: { signal: 'pass', key: 'teamPack.gate.approved', fallback: 'Approved' },
  unapproved: { signal: 'attention', key: 'teamPack.gate.unapproved', fallback: 'Unapproved' },
  stale: { signal: 'attention', key: 'teamPack.gate.stale', fallback: 'Changed · re-approve' },
  'no-command': { signal: 'neutral', key: 'teamPack.gate.noCommand', fallback: 'Check only' }
}

function shortHash(hash: string): string {
  return hash.startsWith('sha256:') ? `sha256:${hash.slice(7, 19)}` : hash.slice(0, 12)
}

export type TeamPackGateApprovalSectionProps = {
  gateReviews: readonly TeamPackGateReviewItem[]
  staleCount: number
  unapprovedCount: number
  needsConfirmation: boolean
  confirmed: boolean
  disabled: boolean
  confirmId: string
  onConfirmedChange: (checked: boolean) => void
}

export function TeamPackGateApprovalSection({
  gateReviews,
  staleCount,
  unapprovedCount,
  needsConfirmation,
  confirmed,
  disabled,
  confirmId,
  onConfirmedChange
}: TeamPackGateApprovalSectionProps): React.JSX.Element {
  const t = useTranslate()
  const hasStaleGates = staleCount > 0
  const hasCommandGates = gateReviews.some((gate) => Boolean(gate.command))

  return (
    <section
      className="space-y-2"
      aria-label={t('teamPack.gates.heading', 'Explicit command gate approval')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('teamPack.gates.heading', 'Explicit command gate approval')}
        </h3>
        <span className="font-mono text-2xs tabular-nums text-muted-foreground">
          {hasStaleGates && (
            <span className="text-signal-attention">
              {t('teamPack.gates.staleCount', '{{count}} changed', { count: staleCount })}
              {' · '}
            </span>
          )}
          {t('teamPack.gates.summaryCount', '{{pending}} pending · {{total}} total', {
            pending: unapprovedCount + staleCount,
            total: gateReviews.length
          })}
        </span>
      </div>

      {hasStaleGates && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-signal-attention/40 bg-status-warning-background px-3 py-2 text-xs text-foreground"
        >
          <AlertTriangle
            aria-hidden="true"
            className="mt-0.5 size-3.5 shrink-0 text-signal-attention"
          />
          <span>
            {t(
              'teamPack.gates.staleBanner',
              'Previously approved command(s) changed in gates.yaml (for example after git pull). Prior fingerprints were invalidated; inspect each command verbatim before re-approving.'
            )}
          </span>
        </div>
      )}

      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {gateReviews.length === 0 ? (
          <p className="px-3 py-2.5 text-xs text-muted-foreground">
            {t('teamPack.gates.empty', 'No verification gates defined in this team pack.')}
          </p>
        ) : (
          gateReviews.map((gate) => {
            const statusMeta = GATE_STATUS_META[gate.approvalStatus]
            const isStale = gate.approvalStatus === 'stale'
            return (
              <div
                key={gate.gateId}
                data-gate-id={gate.gateId}
                data-approval-status={gate.approvalStatus}
                className={cn(
                  'space-y-1.5 px-3 py-2',
                  isStale && 'border-l-2 border-l-signal-attention bg-status-warning-background'
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <Terminal
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="truncate text-xs font-medium text-foreground">
                      {gate.label}
                    </span>
                    <span className="font-mono text-2xs text-muted-foreground">{gate.gateId}</span>
                    {!gate.required && (
                      <span className="text-3xs text-muted-foreground">
                        {t('evidence.optional', 'optional')}
                      </span>
                    )}
                  </div>
                  <TechnicalMetaChip
                    kind="signature"
                    copyable={false}
                    icon={null}
                    signal={statusMeta.signal}
                    value={t(statusMeta.key, statusMeta.fallback)}
                  />
                </div>
                {gate.command && (
                  <div className="space-y-1">
                    <pre className="scrollbar-sleek overflow-x-auto rounded-md border border-border bg-muted/50 px-2.5 py-1.5 font-mono text-xs leading-relaxed whitespace-pre-wrap break-all text-foreground">
                      <code>{gate.command}</code>
                    </pre>
                    {gate.commandHash && (
                      <p
                        className={cn(
                          'font-mono text-3xs tabular-nums',
                          isStale ? 'text-signal-attention' : 'text-muted-foreground'
                        )}
                      >
                        {isStale && gate.previousApprovedHash
                          ? `${shortHash(gate.previousApprovedHash)} → ${shortHash(gate.commandHash)}`
                          : shortHash(gate.commandHash)}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {needsConfirmation ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/35 px-3 py-2.5">
          <Checkbox
            id={confirmId}
            checked={confirmed}
            disabled={disabled}
            onCheckedChange={(checked) => onConfirmedChange(checked === true)}
            className="mt-0.5"
          />
          <Label htmlFor={confirmId} variant="dialog">
            {hasStaleGates
              ? t(
                  'teamPack.gates.confirmStale',
                  'I reviewed the modified gate command(s) above verbatim and approve executing them locally on this host.'
                )
              : t(
                  'teamPack.gates.confirmFresh',
                  'I reviewed every gate command above verbatim and approve executing them locally on this host.'
                )}
          </Label>
        </div>
      ) : (
        hasCommandGates && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-signal-pass" />
            <span>
              {t(
                'teamPack.gates.allApproved',
                'All command gates match previously approved fingerprints on this host.'
              )}
            </span>
          </p>
        )
      )}
    </section>
  )
}
