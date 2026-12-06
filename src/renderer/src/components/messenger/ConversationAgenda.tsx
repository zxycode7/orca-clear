import { CalendarDays, Check, ChevronRight, Circle, CircleAlert, Play } from 'lucide-react'
import { useState } from 'react'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import type { BotGroupMessage } from '../../../../shared/bots/bot-group'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { callBotRpc } from '@/lib/bot-hosts'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useBotHostOffline } from '@/lib/bot-host-views'

export function ConversationAgenda({
  data,
  initialPlan,
  threadId,
  onRead
}: {
  data: BotGroupTranscript
  initialPlan?: string
  threadId?: string
  onRead: (id: string) => void
}) {
  const t = useTranslate()
  const { group, agendas } = data
  const offline = useBotHostOffline(group.hostId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState(initialPlan ?? '')
  const selected = agendas?.find((a) => a.id === selection) ?? agendas?.[0]
  const plan = selected?.agenda
  const request = async (id?: string) => {
    setBusy(true)
    setError('')
    try {
      await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
        groupId: group.id,
        threadId,
        revision: group.revision,
        messageId: createNonSecureContextUuid(),
        agendaAction: id ? { kind: 'approve', plan: id } : { kind: 'draft' },
        text: id
          ? t(
              'agenda.confirmPost',
              'I confirm the assignments and acceptance criteria for {{title}}.',
              { title: plan?.title }
            )
          : t(
              'agenda.requestPost',
              'Draft an agenda from our discussion, with an owner and acceptance criterion for each item.'
            )
      })
      if (!id) {
        setSelection('')
      }
    } catch (e) {
      setError(botErrorText(e))
    }
    setBusy(false)
  }
  const phase = plan?.phase
  const status =
    phase === 'draft'
      ? t('agenda.draft', 'Awaiting confirmation')
      : phase === 'working'
        ? t('agenda.working', 'In progress')
        : phase === 'review'
          ? t('agenda.review', 'Lead review')
          : phase === 'delivered'
            ? t('agenda.delivered', 'Delivered')
            : t('agenda.decision', 'Needs your decision')
  const canSend = !busy && !offline && !group.archived && agendas !== undefined
  return (
    <div className="scrollbar-sleek flex min-h-0 flex-col gap-4 overflow-auto p-4">
      {agendas && agendas.length > 1 && (
        <select
          className="rounded-md border bg-background px-2 py-1 text-sm"
          aria-label={t('agenda.title', 'Agenda')}
          value={selected?.id}
          onChange={(e) => setSelection(e.target.value)}
        >
          {agendas.map((a) => (
            <option value={a.id} key={a.id}>
              {a.agenda.title}
            </option>
          ))}
        </select>
      )}
      {plan && selected ? (
        <>
          <div className="space-y-2">
            <span className="flex items-center gap-2 text-xs font-medium text-callout-note">
              <CalendarDays className="size-4" />
              {status}
            </span>
            <h4 className="text-lg font-semibold">{plan.title}</h4>
            <div className="flex justify-between gap-2 text-xs text-muted-foreground">
              <span>{t('messenger.lead', 'Led by {{name}}', { name: plan.lead.name })}</span>
              <span>
                {t('agenda.receipts', '{{done}} / {{total}} reported', {
                  done: plan.items.filter((i) => i.reported).length,
                  total: plan.items.length
                })}
              </span>
            </div>
          </div>
          <ol className="divide-y border-y">
            {plan.items.map((item) => {
              const live = data.projectRuns?.find((r) => r.post?.id === item.dispatch)
              const Icon =
                item.failed || live?.state === 'unverified'
                  ? CircleAlert
                  : item.reported
                    ? Check
                    : live?.state === 'running'
                      ? Play
                      : Circle
              return (
                <li key={item.id} className="flex items-start gap-2 py-3">
                  <Icon className="mt-1 size-4 shrink-0 text-callout-note" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-sm font-medium">{item.task}</p>
                    <p className="text-xs text-muted-foreground">{item.accept}</p>
                    {item.blocker && (
                      <p
                        className={
                          phase === 'delivered'
                            ? 'text-xs text-muted-foreground'
                            : 'text-xs text-destructive'
                        }
                      >
                        {item.blocker}
                      </p>
                    )}
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span>{item.owner.name}</span>
                      {item.reported && item.dispatch ? (
                        <button
                          className="inline-flex items-center text-callout-note"
                          onClick={() => onRead(item.receipt ?? item.dispatch!)}
                        >
                          {item.failed
                            ? t('agenda.failed', 'Failed')
                            : t('agenda.receipt', 'View report')}
                          <ChevronRight className="size-3" />
                        </button>
                      ) : (
                        <span className="text-muted-foreground">
                          {live?.state === 'running'
                            ? t('agenda.working', 'In progress')
                            : live?.state === 'unverified'
                              ? t('agenda.decision', 'Needs your decision')
                              : item.dispatch
                                ? t('agenda.queued', 'Queued')
                                : null}
                        </span>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>
          {phase === 'draft' && (
            <Button disabled={!canSend} onClick={() => void request(selected.id)}>
              {t('agenda.confirm', 'Confirm and assign')}
            </Button>
          )}
          {plan.reviewId && (
            <Button variant="outline" onClick={() => onRead(plan.reviewReply ?? plan.reviewId!)}>
              {t('agenda.review', 'Lead review')}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(
            'agenda.empty',
            'Discuss the goal in chat, then ask the lead to draft the assignments here.'
          )}
        </p>
      )}
      <Button size="sm" variant="outline" disabled={!canSend} onClick={() => void request()}>
        <CalendarDays />
        {t('agenda.request', 'Request a draft agenda')}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
