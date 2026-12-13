import type { AdversarialLens, AdversarialVerdict } from '../../shared/bots/project-agenda'
import { formatStatusDot, formatTechnicalTable } from '../output/technical-terminal-format'

export type AgendaCritiqueResult = {
  ok: true
  planId: string
  reviewerId: string
  lens: AdversarialLens
  verdict: AdversarialVerdict
  blockingCount: number
  warningCount: number
  nitCount: number
}

export function formatAgendaCritiqueResult(result: AgendaCritiqueResult): string {
  const signal =
    result.verdict === 'approve'
      ? 'pass'
      : result.verdict === 'request-changes'
        ? 'fail'
        : 'attention'
  return [
    formatStatusDot(signal, `Critique staged (${result.reviewerId} · ${result.verdict})`),
    formatTechnicalTable(
      [
        { key: 'plan', label: 'PLAN' },
        { key: 'lens', label: 'LENS' },
        { key: 'verdict', label: 'VERDICT' },
        { key: 'blocking', label: 'BLOCKING', align: 'right' },
        { key: 'optional', label: 'WARN/NIT', align: 'right', muted: true }
      ],
      [
        {
          plan: result.planId,
          lens: result.lens,
          verdict: result.verdict,
          blocking: result.blockingCount,
          optional: `${result.warningCount}/${result.nitCount}`
        }
      ]
    )
  ].join('\n')
}
