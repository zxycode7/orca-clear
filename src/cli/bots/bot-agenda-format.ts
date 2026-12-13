import { formatStatusDot, formatTechnicalTable } from '../output/technical-terminal-format'

export type AgendaProposeResult = {
  ok: true
  planId: string
  title: string
  itemCount: number
  gateCount: number
  protocolVersion: 2
}

export type AgendaReportResult = {
  ok: true
  planId: string
  itemNumber: number
  itemId: string
  status: 'ok' | 'blocked' | 'failed'
  artifactCount: number
}

export type AgendaAmendResult = {
  ok: true
  planId: string
  amendmentId: string
  applied: boolean
  requiresApproval: boolean
  addedCount: number
  updatedCount: number
}

export type AgendaReviewResult = {
  ok: true
  planId: string
  verdict: 'deliver' | 'repair' | 'decision'
  repairCount: number
}

export function formatAgendaProposeResult(result: AgendaProposeResult): string {
  return [
    formatStatusDot('pass', `Agenda staged: ${result.title}`),
    formatTechnicalTable(
      [
        { key: 'plan', label: 'PLAN' },
        { key: 'items', label: 'ITEMS', align: 'right' },
        { key: 'gates', label: 'GATES', align: 'right' },
        { key: 'protocol', label: 'PROTOCOL', align: 'right', muted: true }
      ],
      [
        {
          plan: result.planId,
          items: result.itemCount,
          gates: result.gateCount,
          protocol: `v${result.protocolVersion}`
        }
      ]
    )
  ].join('\n')
}

export function formatAgendaReportResult(result: AgendaReportResult): string {
  return [
    formatStatusDot(
      result.status === 'ok' ? 'pass' : 'attention',
      `Report staged for item #${result.itemNumber} (${result.itemId})`
    ),
    formatTechnicalTable(
      [
        { key: 'plan', label: 'PLAN' },
        { key: 'item', label: 'ITEM' },
        { key: 'status', label: 'STATUS' },
        { key: 'artifacts', label: 'ARTIFACTS', align: 'right' }
      ],
      [
        {
          plan: result.planId,
          item: `#${result.itemNumber}`,
          status: result.status,
          artifacts: result.artifactCount
        }
      ]
    )
  ].join('\n')
}

export function formatAgendaAmendResult(result: AgendaAmendResult): string {
  return [
    formatStatusDot(
      result.applied ? 'pass' : 'attention',
      result.applied
        ? `Amendment ${result.amendmentId} applied`
        : `Amendment ${result.amendmentId} queued for owner approval`
    ),
    formatTechnicalTable(
      [
        { key: 'plan', label: 'PLAN' },
        { key: 'amendment', label: 'AMENDMENT' },
        { key: 'added', label: 'ADDED', align: 'right' },
        { key: 'updated', label: 'UPDATED', align: 'right' },
        { key: 'state', label: 'STATE' }
      ],
      [
        {
          plan: result.planId,
          amendment: result.amendmentId,
          added: result.addedCount,
          updated: result.updatedCount,
          state: result.applied ? 'applied' : 'pending-approval'
        }
      ]
    )
  ].join('\n')
}

export function formatAgendaReviewResult(result: AgendaReviewResult): string {
  return [
    formatStatusDot(
      result.verdict === 'deliver' ? 'pass' : 'attention',
      `Review verdict staged: ${result.verdict}`
    ),
    formatTechnicalTable(
      [
        { key: 'plan', label: 'PLAN' },
        { key: 'verdict', label: 'VERDICT' },
        { key: 'repairs', label: 'REPAIRS', align: 'right' }
      ],
      [
        {
          plan: result.planId,
          verdict: result.verdict,
          repairs: result.repairCount
        }
      ]
    )
  ].join('\n')
}
