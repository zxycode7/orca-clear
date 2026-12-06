import { AgendaAssignments } from './AgendaAssignments'
import { currentRoomAgenda, agendaProgress } from '../../../../shared/bots/project-agenda'
import {
  agendaPhaseLabel,
  agendaDecisionLabel
} from '../../../../shared/bots/project-agenda-labels'
import { Progress } from '@/components/ui/progress'
import { CalendarDays } from 'lucide-react'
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
  const selected = agendas?.find((a) => a.id === selection) ?? currentRoomAgenda(agendas)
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
  const progress = plan && agendaProgress(plan)
  const status = phase && agendaPhaseLabel(t, phase)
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
      {plan && selected && progress ? (
        <>
          <div className="room-agenda-heading space-y-2">
            <span className="flex items-center gap-2 text-xs font-medium text-callout-note">
              <CalendarDays className="size-4" />
              {status}
            </span>
            <h4 className="text-lg font-semibold">{plan.title}</h4>
            <div className="flex justify-between gap-2 text-xs text-muted-foreground">
              <span>{t('messenger.lead', 'Led by {{name}}', { name: plan.lead.name })}</span>
              <span>
                {t('agenda.receipts', '{{done}} / {{total}} reported', {
                  done: progress.reported,
                  total: plan.items.length
                })}
              </span>
            </div>
            <Progress value={(100 * progress.reported) / progress.total} aria-label={status} />
            {plan.decisionReason && (
              <p role="status" className="text-sm">
                {agendaDecisionLabel(t, plan.decisionReason)}
              </p>
            )}
          </div>
          <AgendaAssignments
            key={selected.id}
            plan={plan}
            runs={data.projectRuns}
            onRead={onRead}
          />
          {plan.firstReview && (
            <Button variant="ghost" size="sm" onClick={() => onRead(plan.firstReview!)}>
              {t('agenda.firstReview', 'Initial review')}
            </Button>
          )}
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
