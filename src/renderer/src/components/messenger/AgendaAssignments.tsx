import { useState } from 'react'
import { Check, ChevronDown, Circle, CircleAlert, GitPullRequest, Play } from 'lucide-react'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import type { SubWorktreeMergeStatus } from '../../../../shared/bots/bot-task-workspace'
import {
  activeItemGates,
  type AgendaArtifactRef,
  type AgendaItemGateState,
  type ProjectAgenda
} from '../../../../shared/bots/project-agenda'
import {
  agendaGateStateLabel,
  subWorktreeStatusLabel
} from '../../../../shared/bots/project-agenda-labels'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { AgendaItemGateDetails } from './AgendaItemGateDetails'
import { TechnicalMetaChip, type TechnicalMetaSignal } from './TechnicalMetaChip'

const GATE_SIGNAL: Record<AgendaItemGateState, TechnicalMetaSignal> = {
  idle: 'attention',
  running: 'attention',
  passed: 'pass',
  failed: 'block'
}

const SUB_WORKTREE_SIGNAL: Record<SubWorktreeMergeStatus, TechnicalMetaSignal> = {
  active: 'attention',
  'queued-merge': 'attention',
  merging: 'attention',
  merged: 'pass',
  conflict: 'block',
  abandoned: 'neutral'
}

const DOT_CLASS: Record<TechnicalMetaSignal, string> = {
  neutral: 'bg-muted-foreground/50',
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

function artifactChipKind(kind: AgendaArtifactRef['kind']): 'commit' | 'workspace' | 'signature' {
  if (kind === 'commit') {
    return 'commit'
  }
  if (kind === 'url') {
    return 'signature'
  }
  return 'workspace'
}

export function AgendaAssignments({
  plan,
  runs,
  group,
  threadId,
  planId,
  onRead
}: {
  plan: ProjectAgenda
  runs: BotGroupTranscript['projectRuns']
  group?: BotGroup
  threadId?: string
  planId?: string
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
            item.failed || item.gateState === 'failed' || run?.state === 'unverified'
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
            : item.gateState === 'running'
              ? t('agenda.gateRunning', 'Running verification gates')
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
          const hasGates = activeItemGates(item).length > 0 || (item.gateReceipts?.length ?? 0) > 0
          const gateSignal = item.gateState ? GATE_SIGNAL[item.gateState] : undefined
          const retries = item.gateRetries ?? 0
          const summaryText = item.structuredSummary ?? item.evidence

          return (
            <li key={item.id}>
              <span
                className="room-agenda-marker"
                data-reported={item.reported}
                data-failed={item.failed || item.gateState === 'failed'}
              >
                <Icon className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-mono tabular-nums">#{number}</span>
                  <span className="text-foreground">{item.owner.name}</span>
                  {gateSignal && item.gateState && (
                    <span
                      className="inline-flex items-center gap-1 font-mono text-2xs tabular-nums"
                      title={agendaGateStateLabel(t, item.gateState)}
                    >
                      <span
                        aria-hidden="true"
                        className={cn('size-1.5 rounded-full', DOT_CLASS[gateSignal])}
                      />
                      <span>{agendaGateStateLabel(t, item.gateState)}</span>
                    </span>
                  )}
                  {retries > 0 && (
                    <TechnicalMetaChip
                      kind="signature"
                      icon={null}
                      copyable={false}
                      signal="attention"
                      value={t('agenda.retryCount', 'Retries {{count}}', { count: retries })}
                    />
                  )}
                  <span className="ml-auto font-mono text-2xs tabular-nums">{state}</span>
                </div>

                {item.subWorktree && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <TechnicalMetaChip
                      kind="branch"
                      value={item.subWorktree.branch}
                      signal={SUB_WORKTREE_SIGNAL[item.subWorktree.status]}
                      detail={`${item.subWorktree.branch} · ${subWorktreeStatusLabel(t, item.subWorktree.status)}`}
                    />
                    <TechnicalMetaChip
                      kind="signature"
                      icon={null}
                      copyable={false}
                      signal={SUB_WORKTREE_SIGNAL[item.subWorktree.status]}
                      value={subWorktreeStatusLabel(t, item.subWorktree.status)}
                    />
                    {item.subWorktree.mergedCommit && (
                      <TechnicalMetaChip
                        kind="commit"
                        value={item.subWorktree.mergedCommit}
                        signal="pass"
                      />
                    )}
                    {item.subWorktree.conflictFiles &&
                      item.subWorktree.conflictFiles.length > 0 && (
                        <TechnicalMetaChip
                          kind="signature"
                          icon={null}
                          copyable={false}
                          signal="block"
                          value={t('agenda.conflictFilesCount', '{{count}} conflicts', {
                            count: item.subWorktree.conflictFiles.length
                          })}
                        />
                      )}
                  </div>
                )}

                <details className="room-agenda-item" open={plan.phase === 'draft'}>
                  <summary>
                    <span>{item.task}</span>
                    <ChevronDown className="size-3.5 shrink-0" />
                  </summary>
                  <div className="mt-2 space-y-2 text-xs leading-relaxed">
                    <p>
                      <strong>{t('agenda.acceptance', 'Acceptance')}</strong> · {item.accept}
                    </p>
                    {!!item.after?.length && (
                      <p className="font-mono text-2xs tabular-nums text-muted-foreground">
                        {t('agenda.depends', 'Requires {{items}}', {
                          items: item.after.map((n) => `#${n}`).join(', ')
                        })}
                      </p>
                    )}
                    {summaryText && (
                      <p className="whitespace-pre-wrap break-words text-foreground">
                        {summaryText}
                      </p>
                    )}
                    {!!item.artifactRefs?.length && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {item.artifactRefs.map((ref) => (
                          <TechnicalMetaChip
                            key={`${ref.kind}:${ref.ref}`}
                            kind={artifactChipKind(ref.kind)}
                            value={ref.ref}
                            label={ref.label}
                            copyable
                          />
                        ))}
                      </div>
                    )}
                    {item.blocker && (
                      <div className="flex items-start gap-1.5 rounded-md border border-border bg-muted/50 px-2 py-1.5">
                        <span
                          aria-hidden="true"
                          className="mt-1 size-1.5 shrink-0 rounded-full bg-signal-block"
                        />
                        <p className="whitespace-pre-wrap break-words">
                          <strong>{t('agenda.repair', 'Requested change')}</strong> · {item.blocker}
                        </p>
                      </div>
                    )}
                    {hasGates && plan.phase !== 'draft' && (
                      <AgendaItemGateDetails
                        item={item}
                        group={group}
                        threadId={threadId}
                        planId={planId}
                      />
                    )}
                    {item.priorReceipt && (
                      <Button size="xs" variant="link" onClick={() => onRead(item.priorReceipt!)}>
                        {t('agenda.firstReport', 'Original report')}
                      </Button>
                    )}
                  </div>
                </details>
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
