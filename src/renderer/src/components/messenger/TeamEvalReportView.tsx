import { Fragment, useState } from 'react'
import { ChevronDown, ChevronRight, Package, ShieldCheck } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  TeamEvalReport,
  TeamEvalVariantReport
} from '../../../../shared/bots/team-pack-rpc-contracts'
import { TeamEvalCaseBreakdown } from './TeamEvalCaseBreakdown'
import { TeamEvalPromotionSlot, type TeamEvalPromotionPreview } from './TeamEvalPromotionSlot'
import { TechnicalMetaChip, formatGateDuration } from './TechnicalMetaChip'

const EMPTY_VARIANT_IDS: readonly string[] = []
const NUMERIC_CELL =
  'px-2.5 py-2.5 text-right align-middle font-mono whitespace-nowrap tabular-nums'

const METRIC_COLUMNS = [
  ['teamEval.col.firstPass', 'First-pass', 'px-2.5'],
  ['teamEval.col.gateFailures', 'Gate fails', 'px-2.5'],
  ['teamEval.col.autoRepairs', 'Auto-repairs', 'px-2.5'],
  ['teamEval.col.blockers', 'Blockers', 'px-2.5'],
  ['teamEval.col.turns', 'Turns', 'px-2.5'],
  ['teamEval.col.duration', 'Duration', 'pl-2.5 pr-3.5']
] as const

export type { TeamEvalPromotionPreview }

function formatFirstPassPercent(rate: number): string {
  const clamped = Number.isFinite(rate) ? Math.max(0, Math.min(1, rate)) : 0
  return `${(clamped * 100).toFixed(1)}%`
}

function variantDotClass({ metrics }: TeamEvalVariantReport): string {
  if (metrics.totalCases > 0 && metrics.passedCases === metrics.totalCases) {
    return metrics.firstPassRate >= 1 ? 'bg-signal-pass' : 'bg-signal-attention'
  }
  return 'bg-signal-block'
}

function firstPassRateClass(rate: number): string {
  return rate >= 1 ? 'text-signal-pass' : rate > 0 ? 'text-signal-attention' : 'text-signal-block'
}

function formatRoleBindingsSummary(roleBindings: Readonly<Record<string, string>>): string {
  return Object.entries(roleBindings)
    .map(([role, agent]) => `${role}:${agent}`)
    .join(' · ')
}

export type TeamEvalReportViewProps = {
  report: TeamEvalReport
  promotionPreview?: TeamEvalPromotionPreview | null
  promotionSlot?: React.ReactNode
  defaultExpandedVariantIds?: readonly string[]
  onRequestPromote?: (target: 'project-rule' | 'eval-case', variant: TeamEvalVariantReport) => void
  onConfirmPromotion?: (preview: TeamEvalPromotionPreview) => void | Promise<void>
  onDismissPromotion?: () => void
  className?: string
}

export function TeamEvalReportView({
  report,
  promotionPreview,
  promotionSlot,
  defaultExpandedVariantIds = EMPTY_VARIANT_IDS,
  onRequestPromote,
  onConfirmPromotion,
  onDismissPromotion,
  className
}: TeamEvalReportViewProps): React.JSX.Element {
  const t = useTranslate()
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () => new Set(defaultExpandedVariantIds)
  )

  const toggleVariant = (variantId: string) =>
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (!next.delete(variantId)) {
        next.add(variantId)
      }
      return next
    })

  const defaultVariant = report.variants[0]

  return (
    <div
      data-slot="team-eval-report-view"
      data-pack-id={report.packId}
      className={cn('flex min-w-0 flex-col gap-5 text-foreground', className)}
    >
      <section
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs"
        aria-label={t('teamEval.summary.heading', 'Local evaluation summary')}
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold tracking-[-0.02em] text-foreground">
              {t('teamEval.title', 'Local evaluation matrix')}
            </h2>
            <TechnicalMetaChip
              kind="signature"
              signal="pass"
              copyable={false}
              icon={<ShieldCheck aria-hidden="true" className="size-3 shrink-0" />}
              value={t('teamEval.statelessWorktrees', 'Isolated stateless worktrees')}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <TechnicalMetaChip
              kind="signature"
              copyable
              icon={<Package aria-hidden="true" className="size-3 shrink-0" />}
              value={report.packId}
            />
            <TechnicalMetaChip
              kind="signature"
              copyable={false}
              icon={null}
              value={`v${report.packVersion}`}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs tabular-nums text-muted-foreground">
          <span>
            {t('teamEval.summary.profiles', '{{count}} profiles', {
              count: report.variants.length
            })}
          </span>
          <span>·</span>
          <span className="text-foreground">
            {report.summary.passedCases}/{report.summary.totalCases}{' '}
            {t('teamEval.summary.passed', 'passed')}
          </span>
          <span>·</span>
          <span>
            {formatFirstPassPercent(report.summary.firstPassRate)}{' '}
            {t('teamEval.summary.firstPass', 'first-pass')}
          </span>
          <span>·</span>
          <span>{formatGateDuration(report.summary.durationMs)}</span>
        </div>
      </section>

      <section
        className="overflow-hidden rounded-xl border border-border bg-card shadow-xs"
        aria-label={t('teamEval.matrix.heading', 'Agent matrix comparison')}
      >
        <div className="scrollbar-sleek overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-xs">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
                <th scope="col" className="px-3.5 py-2.5 text-left font-semibold whitespace-nowrap">
                  {t('teamEval.col.profile', 'Profile / role bindings')}
                </th>
                {METRIC_COLUMNS.map(([key, fallback, pad]) => (
                  <th
                    key={key}
                    scope="col"
                    className={cn(pad, 'py-2.5 text-right font-semibold whitespace-nowrap')}
                  >
                    {t(key, fallback)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {report.variants.map((variant) => {
                const expanded = expandedIds.has(variant.variantId)
                const distinctAgents = new Set(Object.values(variant.roleBindings)).size
                const { metrics } = variant
                return (
                  <Fragment key={variant.variantId}>
                    <tr
                      data-variant-id={variant.variantId}
                      className="transition-colors hover:bg-accent/45"
                    >
                      <td className="px-3.5 py-2.5 align-top">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggleVariant(variant.variantId)}
                          className="flex w-full cursor-pointer items-start gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <span
                            aria-hidden="true"
                            className="mt-0.5 grid size-3.5 shrink-0 place-items-center text-muted-foreground"
                          >
                            {expanded ? (
                              <ChevronDown className="size-3.5" />
                            ) : (
                              <ChevronRight className="size-3.5" />
                            )}
                          </span>
                          <span className="min-w-0 flex-1 space-y-0.5">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span
                                aria-hidden="true"
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  variantDotClass(variant)
                                )}
                              />
                              <span className="font-medium text-foreground">{variant.label}</span>
                              <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                                {metrics.passedCases}/{metrics.totalCases}
                              </span>
                              {distinctAgents > 1 && (
                                <span className="font-mono text-3xs text-muted-foreground">
                                  · {distinctAgents} CLIs
                                </span>
                              )}
                            </span>
                            <span className="block font-mono text-2xs leading-snug text-muted-foreground">
                              {formatRoleBindingsSummary(variant.roleBindings)}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td
                        className={cn(
                          NUMERIC_CELL,
                          'font-medium',
                          firstPassRateClass(metrics.firstPassRate)
                        )}
                      >
                        {formatFirstPassPercent(metrics.firstPassRate)}
                      </td>
                      <td
                        className={cn(
                          NUMERIC_CELL,
                          metrics.gateFailures > 0 ? 'text-signal-block' : 'text-muted-foreground'
                        )}
                      >
                        {metrics.gateFailures}
                      </td>
                      <td
                        className={cn(
                          NUMERIC_CELL,
                          metrics.autoRepairs > 0
                            ? 'text-signal-attention'
                            : 'text-muted-foreground'
                        )}
                      >
                        {metrics.autoRepairs}
                      </td>
                      <td
                        className={cn(
                          NUMERIC_CELL,
                          metrics.adversarialBlockers > 0
                            ? 'text-foreground'
                            : 'text-muted-foreground'
                        )}
                      >
                        {metrics.adversarialBlockers}
                      </td>
                      <td className={cn(NUMERIC_CELL, 'text-foreground')}>{metrics.totalTurns}</td>
                      <td className={cn(NUMERIC_CELL, 'pr-3.5 text-muted-foreground')}>
                        {formatGateDuration(metrics.durationMs)}
                      </td>
                    </tr>
                    {expanded && (
                      <tr data-variant-cases={variant.variantId}>
                        <td colSpan={7} className="p-0">
                          <TeamEvalCaseBreakdown
                            variant={variant}
                            onRequestPromote={onRequestPromote}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <TeamEvalPromotionSlot
        preview={promotionPreview}
        customSlot={promotionSlot}
        onRequestRule={
          onRequestPromote && defaultVariant
            ? () => onRequestPromote('project-rule', defaultVariant)
            : undefined
        }
        onRequestEvalCase={
          onRequestPromote && defaultVariant
            ? () => onRequestPromote('eval-case', defaultVariant)
            : undefined
        }
        onConfirm={onConfirmPromotion}
        onDismiss={onDismissPromotion}
      />
    </div>
  )
}
