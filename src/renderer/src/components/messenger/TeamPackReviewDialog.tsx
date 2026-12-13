import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Package, Scale, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type {
  TeamPackGateReviewItem,
  TeamPackInspectionReport
} from '../../../../shared/bots/team-pack-rpc-contracts'
import { computeGateCommandApprovalHash } from '../../../../shared/bots/team-pack-schema'
import { TeamPackGateApprovalSection } from './TeamPackGateApprovalSection'
import { TeamPackRoleBindingSection } from './TeamPackRoleBindingSection'
import { TechnicalMetaChip } from './TechnicalMetaChip'

const SPINNER_DEFER_MS = 200

function collectApprovedHashes(
  gateReviews: readonly TeamPackGateReviewItem[]
): Record<string, string> {
  const hashes: Record<string, string> = {}
  for (const gate of gateReviews) {
    if (!gate.command) {
      continue
    }
    hashes[gate.gateId] = gate.commandHash ?? computeGateCommandApprovalHash(gate.command)
  }
  return hashes
}

export type TeamPackReviewDialogProps = {
  open: boolean
  report: TeamPackInspectionReport
  submitting?: boolean
  error?: string | null
  onOpenChange: (open: boolean) => void
  onApprove: (approvedGateCommandHashes: Record<string, string>) => void | Promise<void>
}

export function TeamPackReviewDialog({
  open,
  report,
  submitting = false,
  error = null,
  onOpenChange,
  onApprove
}: TeamPackReviewDialogProps): React.JSX.Element {
  const t = useTranslate()
  const confirmId = useId()
  const [confirmedScopeKey, setConfirmedScopeKey] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const spinnerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
      }
    },
    []
  )

  // Key confirmation to exact gate hashes so any pack edit immediately resets consent.
  const approvalScopeKey = useMemo(
    () =>
      [
        report.repoId,
        report.hostId,
        report.packId,
        report.version,
        ...report.gateReviews.map(
          (gate) => `${gate.gateId}:${gate.approvalStatus}:${gate.commandHash ?? ''}`
        )
      ].join('|'),
    [report]
  )

  const confirmed = confirmedScopeKey === approvalScopeKey
  const busy = submitting || pending
  const isBlocked = report.bindingPlan.status === 'blocked'
  const hasCommandGates = report.gateReviews.some((gate) => Boolean(gate.command))
  const needsConfirmation = report.requiresGateApproval && hasCommandGates
  const canApply = !busy && !isBlocked && (!needsConfirmation || confirmed)
  const displayError = error ?? submitError

  const handleApprove = async () => {
    if (!canApply) {
      return
    }
    setPending(true)
    setSubmitError(null)
    if (spinnerRef.current !== null) {
      clearTimeout(spinnerRef.current)
    }
    spinnerRef.current = setTimeout(() => setShowSpinner(true), SPINNER_DEFER_MS)
    try {
      await onApprove(collectApprovedHashes(report.gateReviews))
    } catch (cause) {
      setSubmitError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      if (spinnerRef.current !== null) {
        clearTimeout(spinnerRef.current)
        spinnerRef.current = null
      }
      setPending(false)
      setShowSpinner(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) {
          onOpenChange(false)
        }
      }}
    >
      <DialogContent
        surface="security"
        density="compact"
        scrollable
        busy={busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) {
            event.currentTarget
              .querySelector<HTMLElement>('[data-dialog-cancel]')
              ?.focus({ preventScroll: true })
          }
        }}
        className="sm:max-w-2xl"
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {t('teamPack.review.eyebrow', 'Team pack security review')}
            </span>
            <TechnicalMetaChip
              kind="signature"
              signal="pass"
              copyable={false}
              icon={<ShieldCheck aria-hidden="true" className="size-3 shrink-0" />}
              value={t('teamPack.review.statelessBadge', 'Stateless · zero Bot memory')}
            />
          </div>
          <DialogTitle>{report.manifest.name}</DialogTitle>
          {report.manifest.description && (
            <DialogDescription>{report.manifest.description}</DialogDescription>
          )}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <TechnicalMetaChip
              kind="signature"
              copyable
              icon={<Package aria-hidden="true" className="size-3 shrink-0" />}
              value={report.packId}
              detail={`${report.packId} · ${report.repoId}`}
            />
            <TechnicalMetaChip
              kind="signature"
              copyable={false}
              icon={null}
              value={`v${report.version}`}
            />
            <TechnicalMetaChip
              kind="signature"
              copyable={false}
              icon={<Scale aria-hidden="true" className="size-3 shrink-0" />}
              value={report.manifest.license}
            />
            <TechnicalMetaChip kind="workspace" copyable={false} value={report.hostId} />
            {report.evalCount > 0 && (
              <TechnicalMetaChip
                kind="signature"
                copyable={false}
                icon={null}
                value={t('teamPack.review.evalCount', '{{count}} evals', {
                  count: report.evalCount
                })}
              />
            )}
          </div>
        </DialogHeader>

        {report.warnings.length > 0 && (
          <div
            role="status"
            className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
          >
            {report.warnings.map((warning) => (
              <p key={warning} className="flex items-start gap-2">
                <span
                  aria-hidden="true"
                  className="mt-1.5 size-1.5 shrink-0 rounded-full bg-signal-attention"
                />
                <span>{warning}</span>
              </p>
            ))}
          </div>
        )}

        <TeamPackRoleBindingSection
          leadRole={report.manifest.leadRole}
          roles={report.roles}
          bindingPlan={report.bindingPlan}
        />

        <TeamPackGateApprovalSection
          gateReviews={report.gateReviews}
          staleCount={report.staleGateIds.length}
          unapprovedCount={report.unapprovedGateIds.length}
          needsConfirmation={needsConfirmation}
          confirmed={confirmed}
          disabled={busy || isBlocked}
          confirmId={confirmId}
          onConfirmedChange={(checked) => setConfirmedScopeKey(checked ? approvalScopeKey : null)}
        />

        {displayError && (
          <p role="alert" className="text-xs text-destructive">
            {displayError}
          </p>
        )}

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            data-dialog-cancel=""
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            {t('teamPack.review.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            variant="messenger-primary"
            disabled={!canApply}
            onClick={() => void handleApprove()}
          >
            {showSpinner && <LoadingSpinner className="size-3.5" />}
            {needsConfirmation
              ? t('teamPack.review.approveAndApply', 'Approve & apply team pack')
              : t('teamPack.review.apply', 'Apply team pack')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
