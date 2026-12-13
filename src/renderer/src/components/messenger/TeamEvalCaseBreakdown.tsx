import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type {
  TeamEvalCaseResult,
  TeamEvalGateOutcome,
  TeamEvalVariantReport
} from '../../../../shared/bots/team-pack-rpc-contracts'
import { TechnicalMetaChip, formatGateDuration } from './TechnicalMetaChip'

function gateOutcomeDotClass(status: TeamEvalGateOutcome['status']): string {
  if (status === 'passed') {
    return 'bg-signal-pass'
  }
  if (status === 'failed' || status === 'timed-out') {
    return 'bg-signal-block'
  }
  return 'bg-muted-foreground/45'
}

export type TeamEvalCaseBreakdownProps = {
  variant: TeamEvalVariantReport
  onRequestPromote?: (target: 'project-rule' | 'eval-case', variant: TeamEvalVariantReport) => void
}

export function TeamEvalCaseBreakdown({
  variant,
  onRequestPromote
}: TeamEvalCaseBreakdownProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="space-y-2.5 bg-muted/25 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('teamEval.cases.heading', 'Per-case breakdown · {{count}} cases', {
            count: variant.cases.length
          })}
        </span>
        {onRequestPromote && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              onClick={() => onRequestPromote('project-rule', variant)}
            >
              {t('teamEval.promote.toAgentsMd', 'Promote to AGENTS.md')}
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              onClick={() => onRequestPromote('eval-case', variant)}
            >
              {t('teamEval.promote.toEvalCase', 'Save .orca-team/evals/ case')}
            </Button>
          </div>
        )}
      </div>

      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
        {variant.cases.map((evalCase: TeamEvalCaseResult) => (
          <div key={`${variant.variantId}:${evalCase.caseId}`} className="space-y-2 px-3 py-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    evalCase.passed ? 'bg-signal-pass' : 'bg-signal-block'
                  )}
                />
                <span className="truncate text-xs font-medium text-foreground">
                  {evalCase.title}
                </span>
                <span className="font-mono text-2xs text-muted-foreground">{evalCase.caseId}</span>
                <TechnicalMetaChip
                  kind="signature"
                  copyable={false}
                  icon={null}
                  signal={evalCase.passed ? (evalCase.firstPass ? 'pass' : 'attention') : 'block'}
                  value={
                    evalCase.passed
                      ? evalCase.firstPass
                        ? t('teamEval.case.firstPass', 'First-pass')
                        : t('teamEval.case.repaired', 'Auto-repaired')
                      : t('teamEval.case.failed', 'Failed')
                  }
                />
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-3 font-mono text-2xs tabular-nums text-muted-foreground">
                <span>
                  {evalCase.gateFailures} {t('teamEval.case.failsShort', 'fails')}
                </span>
                <span>
                  {evalCase.autoRepairs} {t('teamEval.case.repairsShort', 'repairs')}
                </span>
                <span>
                  {evalCase.adversarialBlockers} {t('teamEval.case.blockersShort', 'blockers')}
                </span>
                <span>
                  {evalCase.totalTurns} {t('teamEval.case.turnsShort', 'turns')}
                </span>
                <span className="text-foreground">{formatGateDuration(evalCase.durationMs)}</span>
              </div>
            </div>

            {evalCase.gates.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {evalCase.gates.map((gate) => (
                  <span
                    key={`${evalCase.caseId}:${gate.gateId}`}
                    title={gate.summary}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-muted/45 px-2 py-0.5 font-mono text-2xs tabular-nums text-foreground"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        gateOutcomeDotClass(gate.status)
                      )}
                    />
                    <span className="truncate">{gate.label}</span>
                    <span className="text-muted-foreground">
                      {formatGateDuration(gate.durationMs)}
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
