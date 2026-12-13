import type { VerificationGate } from '../../../shared/bots/project-agenda'
import type {
  TeamEvalCaseResult,
  TeamEvalGateOutcome,
  TeamEvalMetrics
} from '../../../shared/bots/team-pack-rpc-contracts'
import {
  computeGateCommandApprovalHash,
  isGateApprovalValid,
  type TeamPackEvalCase
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  executeCommandGate,
  executeFileExistsGate,
  executeSchemaCheckGate,
  executeVisualCheckGate,
  type GateExecutionOutcome
} from '../project-agenda-gate-executors'

export function selectEvalCases(
  allCases: readonly TeamPackEvalCase[],
  caseIds: readonly string[] | undefined,
  maxCases: number | undefined
): TeamPackEvalCase[] {
  if (allCases.length === 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Team pack does not define any eval cases under evals/.',
      { remediation: 'Add at least one .yaml case under .orca-team/evals/ before running eval.' }
    )
  }
  const hasExplicitCases = caseIds !== undefined && caseIds.length > 0
  const hasBudget = maxCases !== undefined
  if (!hasExplicitCases && !hasBudget) {
    throw new OrcaDiagnosticError(
      'E_BUDGET_EXCEEDED',
      'Eval execution requires an explicit --case selector or --max-cases budget limit.',
      {
        remediation:
          'Pass --case <case-id> or --max-cases <count> to bound local agent evaluation cost.'
      }
    )
  }

  let selected: TeamPackEvalCase[]
  if (hasExplicitCases) {
    const byId = new Map(allCases.map((entry) => [entry.id, entry]))
    selected = []
    for (const id of new Set(caseIds)) {
      const match = byId.get(id)
      if (!match) {
        throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Unknown eval case id "${id}".`, {
          details: { caseId: id }
        })
      }
      selected.push(match)
    }
  } else {
    selected = [...allCases]
  }

  if (maxCases !== undefined && selected.length > maxCases) {
    selected = selected.slice(0, maxCases)
  }
  return selected
}

export function assertEvalCommandsApprovedIfRequired(
  cases: readonly TeamPackEvalCase[],
  requireApprovedGates: boolean,
  approvedHashes: Readonly<Record<string, string>> | undefined
): void {
  if (!requireApprovedGates) {
    return
  }
  for (const evalCase of cases) {
    for (let index = 0; index < evalCase.gates.length; index += 1) {
      const gate = evalCase.gates[index]
      if (!gate.command) {
        continue
      }
      const gateId = gate.id ?? `gate-${index + 1}`
      const compositeKey = `${evalCase.id}:${gateId}`
      const provided = approvedHashes?.[compositeKey] ?? approvedHashes?.[gateId]
      if (!provided || !isGateApprovalValid(provided, gate.command)) {
        throw new OrcaDiagnosticError(
          'E_GATE_APPROVAL_STALE',
          `Eval case "${evalCase.id}" gate "${gateId}" command requires explicit approval before running.`,
          {
            remediation: 'Review the eval gate command and supply its verified SHA-256 hash.',
            details: {
              caseId: evalCase.id,
              gateId,
              currentHash: computeGateCommandApprovalHash(gate.command)
            }
          }
        )
      }
    }
  }
}

export async function runSingleEvalGate(
  gate: VerificationGate,
  workspacePath: string,
  attempt: number,
  maxDurationMs: number,
  signal: AbortSignal | undefined,
  now: () => number
): Promise<TeamEvalGateOutcome> {
  const startedAt = now()
  let outcome: GateExecutionOutcome
  if (gate.kind === 'command') {
    outcome = await executeCommandGate({
      gate,
      attempt,
      workspacePath,
      command: gate.command ?? '',
      maxItemTimeoutMs: maxDurationMs,
      signal
    })
  } else if (gate.kind === 'file-exists') {
    outcome = await executeFileExistsGate(gate, workspacePath)
  } else if (gate.kind === 'schema-check') {
    outcome = await executeSchemaCheckGate(gate, workspacePath)
  } else {
    outcome = await executeVisualCheckGate({
      gate,
      attempt,
      workspacePath,
      maxItemTimeoutMs: maxDurationMs,
      signal
    })
  }

  return {
    gateId: gate.id,
    kind: gate.kind,
    label: gate.label,
    required: gate.required,
    status: outcome.status,
    durationMs: Math.max(0, now() - startedAt),
    summary: outcome.summary
  }
}

export function summarizeEvalCases(cases: readonly TeamEvalCaseResult[]): TeamEvalMetrics {
  const totalCases = cases.length
  let passedCases = 0
  let firstPasses = 0
  let gateFailures = 0
  let autoRepairs = 0
  let adversarialBlockers = 0
  let totalTurns = 0
  let durationMs = 0

  for (const item of cases) {
    if (item.passed) {
      passedCases += 1
    }
    if (item.firstPass) {
      firstPasses += 1
    }
    gateFailures += item.gateFailures
    autoRepairs += item.autoRepairs
    adversarialBlockers += item.adversarialBlockers
    totalTurns += item.totalTurns
    durationMs += item.durationMs
  }

  return {
    totalCases,
    passedCases,
    firstPassRate: totalCases > 0 ? Number((firstPasses / totalCases).toFixed(4)) : 0,
    gateFailures,
    autoRepairs,
    adversarialBlockers,
    totalTurns,
    durationMs
  }
}
