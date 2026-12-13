import { useId, useMemo, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { ProjectChatRun } from '../../../../shared/bots/bot-group-transcript'
import { agendaProgress, type ProjectAgenda } from '../../../../shared/bots/project-agenda'
import { agendaPhaseLabel } from '../../../../shared/bots/project-agenda-labels'
import { AgendaDagNodeDrawer } from './AgendaDagNodeDrawer'
import { SIGNAL_DOT_CLASS } from './EvidenceSummaryCard'
import { TechnicalMetaChip, formatMemberSignature } from './TechnicalMetaChip'
import {
  DAG_NODE_HEIGHT,
  DAG_NODE_WIDTH,
  buildAgendaDagLayout,
  type AgendaDagNodeState
} from './agenda-dag-layout'

function stateLabel(t: ReturnType<typeof useTranslate>, state: AgendaDagNodeState): string {
  switch (state) {
    case 'passed':
      return t('warRoom.state.passed', 'Passed')
    case 'running':
      return t('warRoom.state.running', 'Running')
    case 'failed':
      return t('warRoom.state.failed', 'Failed')
    case 'blocked':
      return t('warRoom.state.blocked', 'Blocked')
    case 'queued':
      return t('warRoom.state.queued', 'Queued')
    case 'pending':
      return t('warRoom.state.pending', 'Pending')
  }
}

export type AgendaDagWarRoomProps = {
  plan: ProjectAgenda
  runs?: readonly ProjectChatRun[]
  bots?: readonly Bot[]
  subWorktreeByItem?: ReadonlyMap<number, string>
  initialSelectedNumber?: number | null
  onReadReport?: (messageId: string) => void
  onStopNode?: (itemNumber: number) => void
  className?: string
}

export function AgendaDagWarRoom({
  plan,
  runs,
  bots,
  subWorktreeByItem,
  initialSelectedNumber,
  onReadReport,
  onStopNode,
  className
}: AgendaDagWarRoomProps): React.JSX.Element {
  const t = useTranslate()
  const markerId = useId()

  const layout = useMemo(
    () => buildAgendaDagLayout(plan.items, { runs, subWorktreeByItem }),
    [plan.items, runs, subWorktreeByItem]
  )

  const defaultSelected = useMemo(() => {
    if (initialSelectedNumber !== undefined) {
      return initialSelectedNumber
    }
    const attention =
      layout.nodes.find((n) => n.state === 'failed') ??
      layout.nodes.find((n) => n.state === 'running') ??
      layout.nodes[0]
    return attention?.number ?? null
  }, [initialSelectedNumber, layout.nodes])

  const [selectedNumber, setSelectedNumber] = useState<number | null>(defaultSelected)
  const selectedNode =
    selectedNumber !== null ? (layout.nodes.find((n) => n.number === selectedNumber) ?? null) : null

  const botById = useMemo(() => new Map((bots ?? []).map((bot) => [bot.id, bot])), [bots])
  const progress = agendaProgress(plan)
  const phase = agendaPhaseLabel(t, plan.phase)

  return (
    <div
      data-slot="agenda-dag-war-room"
      className={cn('flex min-h-0 flex-1 flex-col bg-background', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-sm font-semibold tracking-[-0.02em] text-foreground">
            {plan.title}
          </h3>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-2xs tabular-nums text-muted-foreground">
            <span>{phase}</span>
            <span>·</span>
            <span>
              {progress.reported}/{progress.total} {t('warRoom.reported', 'reported')}
            </span>
            <span>·</span>
            <span>
              {layout.layerCount} {t('warRoom.stages', 'stages')}
            </span>
            {plan.budget?.maxTotalTurns !== undefined && (
              <>
                <span>·</span>
                <span>
                  {plan.turnsUsed ?? 0}/{plan.budget.maxTotalTurns} {t('warRoom.turns', 'turns')}
                </span>
              </>
            )}
          </div>
        </div>
        <TechnicalMetaChip
          kind="signature"
          copyable={false}
          icon={null}
          value={t('messenger.lead', 'Led by {{name}}', { name: plan.lead.name })}
        />
      </div>

      <div
        className="scrollbar-sleek relative min-h-0 flex-1 overflow-auto bg-muted/20"
        role="region"
        aria-label={t('warRoom.graphLabel', 'Task dependency graph')}
      >
        {layout.nodes.length === 0 ? (
          <p className="p-4 text-xs text-muted-foreground">
            {t('warRoom.empty', 'No tasks in this agenda yet.')}
          </p>
        ) : (
          <div className="relative" style={{ width: layout.width, height: layout.height }}>
            <svg
              aria-hidden="true"
              width={layout.width}
              height={layout.height}
              className="pointer-events-none absolute inset-0"
            >
              <defs>
                <marker
                  id={`${markerId}-muted`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 7 4 L 0 7 z" className="fill-muted-foreground/45" />
                </marker>
                <marker
                  id={`${markerId}-active`}
                  viewBox="0 0 8 8"
                  refX="7"
                  refY="4"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto"
                >
                  <path d="M 0 1 L 7 4 L 0 7 z" className="fill-foreground" />
                </marker>
              </defs>
              {layout.edges.map((edge) => {
                const connected =
                  selectedNumber !== null &&
                  (edge.from === selectedNumber || edge.to === selectedNumber)
                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    fill="none"
                    strokeWidth={connected ? 1.75 : 1.25}
                    className={connected ? 'stroke-foreground/80' : 'stroke-muted-foreground/35'}
                    markerEnd={`url(#${markerId}-${connected ? 'active' : 'muted'})`}
                  />
                )
              })}
            </svg>

            {layout.nodes.map((node) => {
              const selected = node.number === selectedNumber
              const bot = botById.get(node.item.owner.id)
              const modelTag = bot
                ? formatMemberSignature({ agent: bot.agent, model: bot.launch?.model })
                : undefined

              return (
                <button
                  key={node.item.id}
                  type="button"
                  data-dag-node={node.number}
                  data-node-state={node.state}
                  aria-pressed={selected}
                  onClick={() => setSelectedNumber(selected ? null : node.number)}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: DAG_NODE_WIDTH,
                    height: DAG_NODE_HEIGHT
                  }}
                  className={cn(
                    'absolute flex cursor-pointer flex-col justify-between rounded-xl border p-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected
                      ? 'border-foreground/50 bg-card shadow-xs'
                      : 'border-border bg-card hover:border-foreground/25 hover:bg-accent/35'
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-mono text-2xs font-semibold tabular-nums text-muted-foreground">
                      <span>#{node.number}</span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 rounded-full',
                          node.signal === 'neutral'
                            ? 'bg-muted-foreground/45'
                            : SIGNAL_DOT_CLASS[node.signal]
                        )}
                      />
                    </span>
                    <span className="font-mono text-3xs uppercase tracking-wider text-muted-foreground">
                      {stateLabel(t, node.state)}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-xs font-medium leading-snug text-foreground">
                    {node.item.task}
                  </p>

                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="min-w-0 truncate font-mono text-3xs text-muted-foreground">
                      {node.item.owner.name}
                      {modelTag ? ` · ${modelTag}` : ''}
                    </span>
                    <span className="flex shrink-0 items-center gap-1.5 font-mono text-3xs tabular-nums text-muted-foreground">
                      {node.gateTotal > 0 && (
                        <span>
                          {node.gatePassed}/{node.gateTotal}
                        </span>
                      )}
                      {node.subWorktreeLabel && (
                        <span
                          title={node.subWorktreeLabel}
                          className="inline-flex items-center rounded border border-border bg-muted/60 px-1 py-0.5 text-foreground/80"
                        >
                          <GitBranch aria-hidden="true" className="size-2.5" />
                        </span>
                      )}
                    </span>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>

      {selectedNode && (
        <AgendaDagNodeDrawer
          node={selectedNode}
          ownerAgent={botById.get(selectedNode.item.owner.id)?.agent}
          ownerModel={botById.get(selectedNode.item.owner.id)?.launch?.model}
          onReadReport={onReadReport}
          onStopNode={onStopNode}
          onClose={() => setSelectedNumber(null)}
        />
      )}
    </div>
  )
}
