import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, Copy, FileText, Loader2, X } from 'lucide-react'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  activeItemGates,
  type GateExecutionReceipt,
  type ProjectAgendaItem
} from '../../../../shared/bots/project-agenda'
import {
  agendaGateReceiptStatusLabel,
  agendaGateStateLabel
} from '../../../../shared/bots/project-agenda-labels'
import { botErrorText } from '@/components/bots/bot-presentation'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import {
  formatGateDuration,
  TechnicalMetaChip,
  type TechnicalMetaSignal
} from './TechnicalMetaChip'

const RECEIPT_SIGNAL: Record<GateExecutionReceipt['status'], TechnicalMetaSignal> = {
  passed: 'pass',
  failed: 'block',
  'timed-out': 'block',
  skipped: 'neutral'
}

const DOT_CLASS: Record<TechnicalMetaSignal, string> = {
  neutral: 'bg-muted-foreground/50',
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

export function AgendaItemGateDetails({
  item,
  group,
  threadId,
  planId
}: {
  item: ProjectAgendaItem
  group?: BotGroup
  threadId?: string
  planId?: string
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(item.gateState === 'failed')
  const [activeLogPath, setActiveLogPath] = useState<string | null>(null)
  const [logState, setLogState] = useState<
    | { kind: 'idle' }
    | { kind: 'loading' }
    | { kind: 'loaded'; content: string }
    | { kind: 'error'; message: string }
  >({ kind: 'idle' })
  const [copiedLog, setCopiedLog] = useState(false)

  const gates = activeItemGates(item)
  const receipts = item.gateReceipts ?? []
  if (gates.length === 0 && receipts.length === 0) {
    return null
  }

  const gateById = new Map((item.gates ?? []).map((gate) => [gate.id, gate]))
  const canReadLog = Boolean(group && planId)

  const openLog = async (logArtifactPath: string) => {
    if (!group || !planId) {
      return
    }
    if (activeLogPath === logArtifactPath && logState.kind === 'loaded') {
      setActiveLogPath(null)
      setLogState({ kind: 'idle' })
      return
    }
    setActiveLogPath(logArtifactPath)
    setLogState({ kind: 'loading' })
    setCopiedLog(false)
    try {
      const response = await callBotRpc<{ content: string }>(
        group,
        'bots.groups.agenda.readGateLog',
        {
          groupId: group.id,
          threadId,
          planId,
          logArtifactPath
        }
      )
      setLogState({ kind: 'loaded', content: response.content })
    } catch (error) {
      setLogState({ kind: 'error', message: botErrorText(error) })
    }
  }

  const copyLogContent = () => {
    if (logState.kind !== 'loaded') {
      return
    }
    void navigator.clipboard?.writeText(logState.content).then(() => {
      setCopiedLog(true)
      window.setTimeout(() => setCopiedLog(false), 1500)
    })
  }

  return (
    <div className="rounded-md border border-border bg-muted/30">
      <Collapsible open={open} onOpenChange={setOpen}>
        <CollapsibleTrigger variant="summary">
          <span className="flex items-center gap-1.5 text-2xs font-medium text-foreground">
            {open ? (
              <ChevronDown className="size-3 shrink-0" />
            ) : (
              <ChevronRight className="size-3 shrink-0" />
            )}
            <span>{t('agenda.verificationGates', 'Verification gates')}</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              ({receipts.length > 0 ? `${receipts.length}` : `${gates.length}`})
            </span>
          </span>
          {item.gateState && (
            <span className="font-mono text-2xs tabular-nums text-muted-foreground">
              {agendaGateStateLabel(t, item.gateState)}
            </span>
          )}
        </CollapsibleTrigger>
        <CollapsibleContent animation="fade">
          <div className="space-y-2 border-t border-border p-2">
            {receipts.length > 0 ? (
              <div className="space-y-1.5">
                {receipts.map((receipt) => {
                  const signal = RECEIPT_SIGNAL[receipt.status]
                  const gate = gateById.get(receipt.gateId)
                  const isViewing = activeLogPath === receipt.logArtifactPath
                  return (
                    <div
                      key={`${receipt.gateId}:${receipt.attempt}:${receipt.finishedAt}`}
                      className="space-y-1 rounded-md border border-border bg-background p-2 text-2xs"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className={cn('size-1.5 shrink-0 rounded-full', DOT_CLASS[signal])}
                        />
                        <span className="font-medium text-foreground">
                          {gate?.label ?? receipt.gateId}
                        </span>
                        <span className="font-mono tabular-nums text-muted-foreground">
                          #{receipt.attempt}
                        </span>
                        <span className="text-muted-foreground">
                          {agendaGateReceiptStatusLabel(t, receipt.status)}
                        </span>
                        {receipt.exitCode !== undefined && (
                          <span className="font-mono tabular-nums text-muted-foreground">
                            exit {receipt.exitCode}
                          </span>
                        )}
                        <TechnicalMetaChip
                          kind="duration"
                          durationMs={receipt.durationMs}
                          value={formatGateDuration(receipt.durationMs)}
                          copyable={false}
                          className="ml-auto"
                        />
                      </div>
                      {receipt.summary && (
                        <p className="whitespace-pre-wrap break-words text-muted-foreground">
                          {receipt.summary}
                        </p>
                      )}
                      {receipt.logArtifactPath && canReadLog && (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <Button
                            size="xs"
                            variant="ghost"
                            aria-expanded={isViewing}
                            onClick={() => void openLog(receipt.logArtifactPath!)}
                          >
                            <FileText />
                            {isViewing
                              ? t('agenda.hideGateLog', 'Hide log')
                              : t('agenda.viewGateLog', 'View log')}
                          </Button>
                        </div>
                      )}
                      {isViewing && (
                        <div className="mt-1 space-y-1.5 rounded-md border border-border bg-muted/40 p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-mono text-3xs text-muted-foreground">
                              {receipt.logArtifactPath}
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              {logState.kind === 'loaded' && (
                                <Button
                                  size="icon-xs"
                                  variant="ghost"
                                  aria-label={t('common.copy', 'Copy')}
                                  onClick={copyLogContent}
                                >
                                  {copiedLog ? <Check /> : <Copy />}
                                </Button>
                              )}
                              <Button
                                size="icon-xs"
                                variant="ghost"
                                aria-label={t('common.close', 'Close')}
                                onClick={() => {
                                  setActiveLogPath(null)
                                  setLogState({ kind: 'idle' })
                                }}
                              >
                                <X />
                              </Button>
                            </div>
                          </div>
                          {logState.kind === 'loading' && (
                            <p className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                              <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
                              {t('agenda.loadingGateLog', 'Loading verification log…')}
                            </p>
                          )}
                          {logState.kind === 'error' && (
                            <p role="alert" className="text-2xs text-destructive">
                              {logState.message}
                            </p>
                          )}
                          {logState.kind === 'loaded' && (
                            <pre className="scrollbar-sleek max-h-52 overflow-auto whitespace-pre-wrap break-all font-mono text-3xs leading-relaxed text-foreground">
                              {logState.content || t('agenda.emptyGateLog', '(No output captured)')}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : (
              <div className="space-y-1">
                {gates.map((gate) => (
                  <div
                    key={gate.id}
                    className="space-y-0.5 rounded-md border border-border bg-background px-2 py-1.5 text-2xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-foreground">{gate.label}</span>
                      <span className="font-mono text-3xs text-muted-foreground">{gate.kind}</span>
                    </div>
                    {(gate.command || gate.targetPath) && (
                      <code className="block break-all font-mono text-3xs text-muted-foreground">
                        {gate.command ?? gate.targetPath}
                      </code>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </div>
  )
}
