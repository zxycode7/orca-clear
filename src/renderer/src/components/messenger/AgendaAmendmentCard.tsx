import { useState } from 'react'
import { GitBranchPlus } from 'lucide-react'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { AgendaAmendment } from '../../../../shared/bots/project-agenda'
import { botErrorText } from '@/components/bots/bot-presentation'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'

export function AgendaAmendmentCard({
  group,
  threadId,
  planId,
  amendment,
  disabled
}: {
  group: BotGroup
  threadId?: string
  planId: string
  amendment: AgendaAmendment
  disabled: boolean
}) {
  const t = useTranslate()
  const [pendingAction, setPendingAction] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState('')

  if (amendment.status !== 'pending') {
    return null
  }

  const submitDecision = async (action: 'approve' | 'reject') => {
    setPendingAction(action)
    setError('')
    try {
      await callBotRpc(
        group,
        action === 'approve'
          ? 'bots.groups.agenda.approveAmendment'
          : 'bots.groups.agenda.rejectAmendment',
        {
          groupId: group.id,
          threadId,
          planId,
          amendmentId: amendment.id
        }
      )
    } catch (err) {
      setError(botErrorText(err))
    } finally {
      setPendingAction(null)
    }
  }

  return (
    <section
      aria-label={t('agenda.pendingAmendmentTitle', 'Pending agenda amendment')}
      className="space-y-2.5 rounded-lg border border-border bg-card p-3 shadow-xs"
    >
      <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-signal-attention" />
        <GitBranchPlus className="size-3.5 text-muted-foreground" />
        <span>{t('agenda.pendingAmendmentTitle', 'Pending agenda amendment')}</span>
        <span className="ml-auto text-2xs font-normal text-muted-foreground">
          {amendment.proposedBy.name}
        </span>
      </div>

      <p className="text-xs leading-relaxed text-foreground">{amendment.reason}</p>

      {amendment.addItems.length > 0 && (
        <div className="space-y-1 rounded-md border border-border bg-background p-2 text-2xs">
          <div className="font-semibold uppercase tracking-wider text-muted-foreground">
            {t('agenda.amendmentAddItems', 'Add tasks')} ({amendment.addItems.length})
          </div>
          {amendment.addItems.map((item) => (
            <div
              key={item.id ?? `${item.owner.id}:${item.task}`}
              className="space-y-0.5 text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{item.task}</span>
                <span className="shrink-0 text-muted-foreground">{item.owner.name}</span>
              </div>
              {!!item.gates?.length && (
                <p className="font-mono tabular-nums text-muted-foreground">
                  {t('agenda.gatesCount', '{{count}} gates', { count: item.gates.length })}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {amendment.updateItems.length > 0 && (
        <div className="space-y-1 rounded-md border border-border bg-background p-2 text-2xs">
          <div className="font-semibold uppercase tracking-wider text-muted-foreground">
            {t('agenda.amendmentUpdateItems', 'Update tasks')} ({amendment.updateItems.length})
          </div>
          {amendment.updateItems.map((update) => (
            <div key={update.itemNumber} className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono tabular-nums text-foreground">#{update.itemNumber}</span>
              {update.owner && <span className="text-muted-foreground">→ {update.owner.name}</span>}
              {update.task && <span className="truncate text-foreground">{update.task}</span>}
              {update.after && (
                <span className="font-mono tabular-nums text-muted-foreground">
                  after {update.after.map((n) => `#${n}`).join(', ')}
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {amendment.budgetOverride && (
        <p className="font-mono text-2xs tabular-nums text-muted-foreground">
          {t('agenda.amendmentBudgetChange', 'Includes budget update')}
        </p>
      )}

      <div className="flex items-center gap-2 pt-0.5">
        <Button
          size="sm"
          disabled={disabled || pendingAction !== null}
          onClick={() => void submitDecision('approve')}
        >
          {t('agenda.approveAmendment', 'Approve change')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={disabled || pendingAction !== null}
          onClick={() => void submitDecision('reject')}
        >
          {t('agenda.rejectAmendment', 'Reject')}
        </Button>
      </div>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </section>
  )
}
