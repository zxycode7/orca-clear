import { FileText, OctagonX, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { agendaGateReceiptStatusLabel } from '../../../../shared/bots/project-agenda-labels'
import { SIGNAL_DOT_CLASS } from './EvidenceSummaryCard'
import { TechnicalMetaChip, formatGateDuration, formatMemberSignature } from './TechnicalMetaChip'
import type { AgendaDagPositionedNode } from './agenda-dag-layout'

function receiptDotClass(
  status: 'passed' | 'failed' | 'timed-out' | 'skipped' | 'pending'
): string {
  if (status === 'passed') {
    return 'bg-signal-pass'
  }
  if (status === 'failed' || status === 'timed-out') {
    return 'bg-signal-block'
  }
  return 'bg-muted-foreground/45'
}

export function AgendaDagNodeDrawer({
  node,
  ownerAgent,
  ownerModel,
  onReadReport,
  onStopNode,
  onClose
}: {
  node: AgendaDagPositionedNode
  ownerAgent?: string
  ownerModel?: string
  onReadReport?: (messageId: string) => void
  onStopNode?: (itemNumber: number) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { item } = node
  const reportId = item.receipt ?? (item.reported ? item.dispatch : undefined)
  const receipts = item.gateReceipts ?? []
  const gates = (item.gates ?? []).filter((gate) => !gate.disabled)
  const gateLabelById = new Map(gates.map((gate) => [gate.id, gate.label]))
  const signature = ownerAgent
    ? formatMemberSignature({ agent: ownerAgent, model: ownerModel })
    : null

  return (
    <section
      data-slot="agenda-dag-node-drawer"
      aria-label={t('warRoom.nodeDetails', 'Task node details')}
      className="shrink-0 space-y-3 border-t border-border bg-card p-3.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-2xs font-semibold tabular-nums text-muted-foreground">
              #{node.number}
            </span>
            {node.signal !== 'neutral' && (
              <span
                aria-hidden="true"
                className={cn('size-1.5 rounded-full', SIGNAL_DOT_CLASS[node.signal])}
              />
            )}
            <h4 className="truncate text-sm font-semibold tracking-[-0.015em] text-foreground">
              {item.task}
            </h4>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">{item.owner.name}</span>
            {signature && <TechnicalMetaChip kind="signature" copyable={false} value={signature} />}
            {node.subWorktreeLabel && (
              <TechnicalMetaChip
                kind="branch"
                value={node.subWorktreeLabel}
                copyable={node.subWorktreeLabel !== 'sub-worktree'}
              />
            )}
            {item.after && item.after.length > 0 && (
              <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                {t('agenda.depends', 'Requires {{items}}', {
                  items: item.after.map((n) => `#${n}`).join(', ')
                })}
              </span>
            )}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('warRoom.closeDrawer', 'Close node details')}
          onClick={onClose}
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      <p className="text-xs leading-relaxed text-muted-foreground">
        <span className="font-medium text-foreground">
          {t('agenda.acceptance', 'Acceptance')}:{' '}
        </span>
        {item.accept}
      </p>

      {(item.blocker || node.state === 'failed') && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-border bg-muted/45 px-2.5 py-2 text-xs text-foreground"
        >
          <span
            aria-hidden="true"
            className="mt-1 size-1.5 shrink-0 rounded-full bg-signal-block"
          />
          <p className="min-w-0 flex-1 leading-relaxed">
            {item.blocker ??
              t(
                'warRoom.failedNoBlocker',
                'Task or required verification gate failed. Inspect gate receipts below.'
              )}
          </p>
        </div>
      )}

      {(receipts.length > 0 || gates.length > 0) && (
        <div className="space-y-1.5">
          <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
            {t('warRoom.gateReceipts', 'Gate receipts')}
          </p>
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
            {receipts.length > 0
              ? receipts.map((receipt) => (
                  <div
                    key={`${receipt.gateId}-${receipt.attempt}`}
                    className="space-y-1 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          receiptDotClass(receipt.status)
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {gateLabelById.get(receipt.gateId) ?? receipt.gateId}
                      </span>
                      <span className="shrink-0 font-mono text-3xs tabular-nums text-muted-foreground">
                        {agendaGateReceiptStatusLabel(t, receipt.status)} · #{receipt.attempt}
                      </span>
                      <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">
                        {formatGateDuration(receipt.durationMs)}
                      </span>
                    </div>
                    {receipt.summary && (
                      <p className="truncate font-mono text-2xs text-muted-foreground">
                        {receipt.summary}
                      </p>
                    )}
                  </div>
                ))
              : gates.map((gate) => (
                  <div key={gate.id} className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                    <span
                      aria-hidden="true"
                      className={cn('size-1.5 shrink-0 rounded-full', receiptDotClass('pending'))}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                      {gate.label}
                    </span>
                    <span className="shrink-0 font-mono text-3xs text-muted-foreground">
                      {t('warRoom.gatePending', 'Pending')}
                    </span>
                  </div>
                ))}
          </div>
        </div>
      )}

      {(reportId || (node.state === 'running' && onStopNode)) && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {reportId && onReadReport && (
            <Button
              type="button"
              variant="outline"
              size="xs"
              onClick={() => onReadReport(reportId)}
            >
              <FileText aria-hidden="true" />
              {t('agenda.receipt', 'View report')}
            </Button>
          )}
          {node.state === 'running' && onStopNode && (
            <Button
              type="button"
              variant="ghost-muted-destructive"
              size="xs"
              onClick={() => onStopNode(node.number)}
            >
              <OctagonX aria-hidden="true" />
              {t('warRoom.stopNode', 'Stop node')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
