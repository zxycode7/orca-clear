import type {
  TeamEvalReport,
  TeamPackApplyResult,
  TeamPackInspectionReport
} from '../../shared/bots/team-pack-rpc-contracts'
import type {
  ExportTeamPackArchiveResult,
  ExportTeamPackDirectoryResult
} from '../../main/bots/team-packs/team-pack-exporter'
import type { ValidTeamPack } from '../../main/bots/team-packs/team-pack-validator'
import {
  formatStatusDot,
  formatTechnicalTable,
  type TechnicalStatusDot
} from '../output/technical-terminal-format'

function gateStatusDot(
  status: 'approved' | 'unapproved' | 'stale' | 'no-command'
): TechnicalStatusDot {
  if (status === 'approved') {
    return 'pass'
  }
  if (status === 'stale') {
    return 'fail'
  }
  if (status === 'unapproved') {
    return 'attention'
  }
  return 'pending'
}

function formatDurationMs(ms: number): string {
  if (ms < 1_000) {
    return `${ms} ms`
  }
  return `${(ms / 1_000).toFixed(2)} s`
}

export function formatTeamValidateResult(pack: ValidTeamPack): string {
  const lines = [
    formatStatusDot(
      'pass',
      `Team pack valid: ${pack.manifest.name} (${pack.manifest.id}@${pack.manifest.version})`
    ),
    formatTechnicalTable(
      [
        { key: 'role', label: 'ROLE' },
        { key: 'access', label: 'ACCESS' },
        { key: 'capabilities', label: 'CAPABILITIES' },
        { key: 'heterogeneous', label: 'DIFF-FROM', muted: true },
        { key: 'lens', label: 'LENS', muted: true }
      ],
      pack.manifest.roles.map((role) => ({
        role: role.id === pack.manifest.leadRole ? `${role.id} (lead)` : role.id,
        access: role.readOnly ? 'read-only' : 'write',
        capabilities: role.preferredCapabilities.join(', ') || '—',
        heterogeneous: role.preferDifferentProviderFrom ?? '—',
        lens: role.adversarialLens ?? '—'
      }))
    ),
    formatTechnicalTable(
      [
        { key: 'license', label: 'LICENSE' },
        { key: 'roles', label: 'ROLES', align: 'right' },
        { key: 'gates', label: 'GATES', align: 'right' },
        { key: 'evals', label: 'EVALS', align: 'right' }
      ],
      [
        {
          license: pack.manifest.license,
          roles: pack.roles.length,
          gates: pack.gates.length,
          evals: pack.evals.length
        }
      ]
    )
  ]
  for (const warning of pack.warnings) {
    lines.push(formatStatusDot('attention', warning))
  }
  return lines.join('\n')
}

export function formatTeamExportResult(
  result: ExportTeamPackDirectoryResult | ExportTeamPackArchiveResult
): string {
  const target = 'archivePath' in result ? result.archivePath : result.outputDir
  const kind = 'archivePath' in result ? 'archive' : 'directory'
  const lines = [
    formatStatusDot('pass', `Exported team pack ${result.manifest.id}@${result.manifest.version}`),
    formatTechnicalTable(
      [
        { key: 'format', label: 'FORMAT' },
        { key: 'files', label: 'FILES', align: 'right' },
        { key: 'gates', label: 'GATES', align: 'right' },
        { key: 'evals', label: 'EVALS', align: 'right' },
        { key: 'target', label: 'OUTPUT', muted: true }
      ],
      [
        {
          format: kind,
          files: result.files.length,
          gates: result.gateCount,
          evals: result.evalCount,
          target
        }
      ]
    )
  ]
  if (result.strippedSummary.length > 0) {
    lines.push(
      formatStatusDot(
        'attention',
        `Sanitized private fields before export: ${result.strippedSummary.join(', ')}`
      )
    )
  }
  return lines.join('\n')
}

export function formatTeamInspectResult(report: TeamPackInspectionReport): string {
  const bindingMap = new Map(
    report.bindingPlan.status === 'ready'
      ? report.bindingPlan.bindings.map((binding) => [binding.slotId, binding])
      : []
  )
  const lines = [
    formatStatusDot(
      report.requiresGateApproval ? 'attention' : 'pass',
      report.requiresGateApproval
        ? `Review required before applying ${report.packId}@${report.version}`
        : `Ready to apply ${report.packId}@${report.version}`
    ),
    formatTechnicalTable(
      [
        { key: 'role', label: 'ROLE' },
        { key: 'access', label: 'ACCESS' },
        { key: 'agent', label: 'MAPPED AGENT' },
        { key: 'source', label: 'BINDING', muted: true }
      ],
      report.manifest.roles.map((role) => {
        const bound = bindingMap.get(role.id)
        return {
          role: role.id,
          access: role.readOnly ? 'read-only' : 'write',
          agent: bound
            ? { text: bound.displayName, status: 'pass' }
            : { text: 'unassigned', status: 'fail' },
          source: bound?.source ?? 'blocked'
        }
      })
    )
  ]

  if (report.gateReviews.length > 0) {
    lines.push(
      formatTechnicalTable(
        [
          { key: 'gate', label: 'GATE' },
          { key: 'status', label: 'APPROVAL' },
          { key: 'command', label: 'COMMAND' },
          { key: 'hash', label: 'HASH', muted: true }
        ],
        report.gateReviews.map((gate) => ({
          gate: gate.gateId,
          status: { text: gate.approvalStatus, status: gateStatusDot(gate.approvalStatus) },
          command: gate.command ?? `(${gate.kind})`,
          hash: gate.commandHash ? gate.commandHash.slice(0, 19) : '—'
        }))
      )
    )
  }

  if (report.requiresGateApproval) {
    lines.push(
      '  hint: Re-run with --approve-gates or --approve-hash <gateId>=<sha256:...> after reviewing every command above.'
    )
  }
  return lines.join('\n')
}

export function formatTeamApplyResult(result: TeamPackApplyResult): string {
  return [
    formatStatusDot('pass', `Applied team pack ${result.packId}@${result.version}`),
    formatTechnicalTable(
      [
        { key: 'repo', label: 'REPO' },
        { key: 'host', label: 'HOST', muted: true },
        { key: 'roles', label: 'ROLES', align: 'right' },
        { key: 'approvedGates', label: 'APPROVED GATES', align: 'right' }
      ],
      [
        {
          repo: result.repoId,
          host: result.hostId,
          roles: result.manifest.roles.length,
          approvedGates: result.approvedGates.length
        }
      ]
    )
  ].join('\n')
}

export function formatTeamEvalReport(report: TeamEvalReport): string {
  const allPassed = report.summary.passedCases === report.summary.totalCases
  return [
    formatStatusDot(
      allPassed ? 'pass' : 'attention',
      `Eval ${report.packId}@${report.packVersion}: ${report.summary.passedCases}/${report.summary.totalCases} passed`
    ),
    formatTechnicalTable(
      [
        { key: 'variant', label: 'VARIANT' },
        { key: 'passed', label: 'PASS', align: 'right' },
        { key: 'firstPass', label: 'FIRST PASS', align: 'right' },
        { key: 'failures', label: 'GATE FAILS', align: 'right' },
        { key: 'repairs', label: 'REPAIRS', align: 'right' },
        { key: 'blockers', label: 'BLOCKERS', align: 'right' },
        { key: 'turns', label: 'TURNS', align: 'right' },
        { key: 'duration', label: 'DURATION', align: 'right', muted: true }
      ],
      report.variants.map((variant) => ({
        variant: {
          text: variant.label,
          status: variant.metrics.passedCases === variant.metrics.totalCases ? 'pass' : 'fail'
        },
        passed: `${variant.metrics.passedCases}/${variant.metrics.totalCases}`,
        firstPass: `${Math.round(variant.metrics.firstPassRate * 100)}%`,
        failures: variant.metrics.gateFailures,
        repairs: variant.metrics.autoRepairs,
        blockers: variant.metrics.adversarialBlockers,
        turns: variant.metrics.totalTurns,
        duration: formatDurationMs(variant.metrics.durationMs)
      }))
    )
  ].join('\n')
}
