import { useState } from 'react'
import { Check, ChevronDown, Circle, CircleAlert, GitPullRequest, Play } from 'lucide-react'
import type { ProjectAgenda } from '../../../../shared/bots/project-agenda'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import { useTranslate } from '@/i18n/use-translate'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'

export function AgendaAssignments({
  plan,
  runs,
  onRead
}: {
  plan: ProjectAgenda
  runs: BotGroupTranscript['projectRuns']
  onRead: (id: string) => void
}) {
  const t = useTranslate()
  const [query, setQuery] = useState('')
  const [unfinished, setUnfinished] = useState(false)
  const needle = query.trim().toLocaleLowerCase()
  const rows = plan.items
    .map((item, index) => ({ item, number: index + 1 }))
    .filter(
      ({ item, number }) =>
        (!unfinished || !item.reported || item.failed) &&
        (!needle ||
          [item.task, item.owner.name, item.accept, item.blocker, `#${number}`]
            .join(' ')
            .toLocaleLowerCase()
            .includes(needle))
    )
  return (
    <section className="space-y-2">
      {(plan.items.length > 4 || query) && (
        <div className="flex items-center gap-2">
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('agenda.filter', 'Find a task or owner')}
            aria-label={t('agenda.filter', 'Find a task or owner')}
          />
          <Button
            variant={unfinished ? 'secondary' : 'ghost'}
            size="sm"
            aria-pressed={unfinished}
            onClick={() => setUnfinished(!unfinished)}
          >
            {t('agenda.openItems', 'Unresolved')}
          </Button>
        </div>
      )}
      <ol className="room-agenda-timeline">
        {rows.map(({ item, number }) => {
          const run = runs?.find((r) => r.post?.id === item.dispatch)
          const Icon =
            item.failed || run?.state === 'unverified'
              ? CircleAlert
              : item.reported
                ? Check
                : run?.state === 'running'
                  ? Play
                  : item.after?.length && !item.dispatch
                    ? GitPullRequest
                    : Circle
          const state = item.failed
            ? t('agenda.failed', 'Failed')
            : item.reported
              ? t('agenda.reported', 'Reported')
              : run?.state === 'unverified'
                ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
                : run?.state === 'running'
                  ? t('agenda.working', 'In progress')
                  : item.dispatch
                    ? t('agenda.queued', 'Queued')
                    : plan.phase === 'working' || plan.phase === 'decision'
                      ? t('agenda.waiting', 'Waiting')
                      : ''
          const report = item.receipt ?? (item.reported ? item.dispatch : undefined)
          return (
            <li key={item.id}>
              <span
                className="room-agenda-marker"
                data-reported={item.reported}
                data-failed={item.failed}
              >
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">#{number}</span>
                  <span>{item.owner.name}</span>
                  <span className="ml-auto">{state}</span>
                </div>
                <details className="room-agenda-item">
                  <summary>
                    <span>{item.task}</span>
                    <ChevronDown className="size-3.5 shrink-0" />
                  </summary>
                  <div className="mt-2 space-y-2 text-xs leading-relaxed">
                    {plan.phase !== 'draft' && (
                      <p>
                        <strong>{t('agenda.acceptance', 'Acceptance')}</strong> · {item.accept}
                      </p>
                    )}
                    {plan.phase !== 'draft' && !!item.after?.length && (
                      <p>
                        {t('agenda.depends', 'Requires {{items}}', {
                          items: item.after.map((n) => `#${n}`).join(', ')
                        })}
                      </p>
                    )}
                    {item.evidence && (
                      <p className="whitespace-pre-wrap break-words">{item.evidence}</p>
                    )}
                    {item.blocker && (
                      <p>
                        <strong>{t('agenda.repair', 'Requested change')}</strong> · {item.blocker}
                      </p>
                    )}
                    {item.priorReceipt && (
                      <Button size="xs" variant="link" onClick={() => onRead(item.priorReceipt!)}>
                        {t('agenda.firstReport', 'Original report')}
                      </Button>
                    )}
                  </div>
                </details>
                {plan.phase === 'draft' && (
                  <div className="text-xs text-muted-foreground">
                    {item.accept}
                    {!!item.after?.length && (
                      <p>
                        {t('agenda.depends', 'Requires {{items}}', {
                          items: item.after.map((n) => `#${n}`).join(', ')
                        })}
                      </p>
                    )}
                  </div>
                )}
                {report && (
                  <Button
                    size="inlineText"
                    variant="link"
                    className="mt-1"
                    onClick={() => onRead(report)}
                  >
                    {t('agenda.receipt', 'View report')}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {!rows.length && (
        <p role="status" className="p-3 text-sm text-muted-foreground">
          {t('agenda.noMatches', 'No matching assignments')}
        </p>
      )}
    </section>
  )
}
