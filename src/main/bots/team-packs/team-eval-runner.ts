import { resolve } from 'node:path'
import type { VerificationGate } from '../../../shared/bots/project-agenda'
import type {
  TeamEvalCaseResult,
  TeamEvalGateOutcome,
  TeamEvalMatrix,
  TeamEvalMatrixVariant,
  TeamEvalReport,
  TeamEvalVariantReport
} from '../../../shared/bots/team-pack-rpc-contracts'
import type { TeamPackEvalCase } from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  assertEvalCommandsApprovedIfRequired,
  runSingleEvalGate,
  selectEvalCases,
  summarizeEvalCases
} from './team-eval-metrics-and-gates'
import { createIsolatedEvalWorkspace } from './team-eval-workspace'
import { extractTeamPackZipToTempDir, isTeamPackArchivePath } from './team-pack-archive'
import { assertValidTeamPackDirectory, type LoadedTeamPackRole } from './team-pack-validator'

const DEFAULT_MAX_RUNS = 20

export type StatelessEvalTurnInput = {
  caseId: string
  title: string
  prompt: string
  workspacePath: string
  variant: TeamEvalMatrixVariant
  roles: readonly LoadedTeamPackRole[]
  round: number
  maxTurns: number
  maxDurationMs: number
  priorGateFailures?: readonly TeamEvalGateOutcome[]
}

export type StatelessEvalTurnOutcome = {
  turnsUsed: number
  adversarialBlockers?: number
}

export type TeamEvalTurnExecutor = (
  input: StatelessEvalTurnInput
) => Promise<StatelessEvalTurnOutcome>

export type RunTeamPackEvalInput = {
  packPath: string
  projectDir: string
  caseIds?: readonly string[]
  maxCases?: number
  maxRuns?: number
  maxAutoRepairRounds?: number
  matrix?: TeamEvalMatrix
  executor?: TeamEvalTurnExecutor
  requireApprovedGates?: boolean
  approvedGateCommandHashes?: Readonly<Record<string, string>>
  signal?: AbortSignal
  now?: () => number
}

async function executeEvalCaseInSandbox(input: {
  projectDir: string
  evalCase: TeamPackEvalCase
  variant: TeamEvalMatrixVariant
  roles: readonly LoadedTeamPackRole[]
  executor: TeamEvalTurnExecutor | undefined
  maxAutoRepairRounds: number
  signal: AbortSignal | undefined
  now: () => number
}): Promise<TeamEvalCaseResult> {
  const startedAt = input.now()
  const isolated = await createIsolatedEvalWorkspace(input.projectDir, input.evalCase.baseRef)
  const normalizedGates: VerificationGate[] = input.evalCase.gates.map((gate, index) => ({
    ...gate,
    id: gate.id ?? `gate-${index + 1}`
  }))

  let totalTurns = 0
  let autoRepairs = 0
  let adversarialBlockers = 0
  let gateFailures = 0
  let firstPass = false
  let passed = false
  let latestGates: TeamEvalGateOutcome[] = []

  try {
    const maxRounds = input.executor ? Math.max(0, input.maxAutoRepairRounds) : 0
    for (let round = 0; round <= maxRounds; round += 1) {
      if (round > 0) {
        autoRepairs += 1
      }
      if (input.executor) {
        const turnResult = await input.executor({
          caseId: input.evalCase.id,
          title: input.evalCase.title,
          prompt: input.evalCase.prompt,
          workspacePath: isolated.workspacePath,
          variant: input.variant,
          roles: input.roles,
          round,
          maxTurns: input.evalCase.maxTurns,
          maxDurationMs: input.evalCase.maxDurationMs,
          ...(round > 0
            ? { priorGateFailures: latestGates.filter((gate) => gate.status !== 'passed') }
            : {})
        })
        totalTurns += Math.max(1, Math.floor(turnResult.turnsUsed))
        adversarialBlockers += Math.max(0, Math.floor(turnResult.adversarialBlockers ?? 0))
      } else {
        totalTurns += 1
      }

      const roundOutcomes: TeamEvalGateOutcome[] = []
      for (const gate of normalizedGates) {
        const gateResult = await runSingleEvalGate(
          gate,
          isolated.workspacePath,
          round + 1,
          input.evalCase.maxDurationMs,
          input.signal,
          input.now
        )
        roundOutcomes.push(gateResult)
        if (gateResult.status === 'failed' || gateResult.status === 'timed-out') {
          gateFailures += 1
        }
      }
      latestGates = roundOutcomes

      const requiredPassed = roundOutcomes.every(
        (gate) => !gate.required || gate.status === 'passed'
      )
      if (requiredPassed) {
        passed = true
        if (round === 0) {
          firstPass = true
        }
        break
      }
      if (totalTurns >= input.evalCase.maxTurns) {
        break
      }
    }
  } finally {
    await isolated.cleanup()
  }

  return {
    caseId: input.evalCase.id,
    title: input.evalCase.title,
    variantId: input.variant.id,
    passed,
    firstPass,
    gateFailures,
    autoRepairs,
    adversarialBlockers,
    totalTurns,
    durationMs: Math.max(0, input.now() - startedAt),
    gates: latestGates
  }
}

/** Runs `.orca-team/evals/*.yaml` cases in isolated workspaces with strictly stateless inputs. */
export async function runTeamPackEval(input: RunTeamPackEvalInput): Promise<TeamEvalReport> {
  const now = input.now ?? Date.now
  const resolvedPackPath = resolve(input.packPath)
  const extracted = isTeamPackArchivePath(resolvedPackPath)
    ? await extractTeamPackZipToTempDir(resolvedPackPath)
    : null

  try {
    const validated = await assertValidTeamPackDirectory(extracted?.packDir ?? resolvedPackPath)
    const selectedCases = selectEvalCases(validated.evals, input.caseIds, input.maxCases)
    const variants: TeamEvalMatrixVariant[] = input.matrix?.variants.length
      ? [...input.matrix.variants]
      : [{ id: 'default', label: 'Default', roleBindings: {} }]

    const maxRuns = input.maxRuns ?? DEFAULT_MAX_RUNS
    const totalPlannedRuns = selectedCases.length * variants.length
    if (totalPlannedRuns > maxRuns) {
      throw new OrcaDiagnosticError(
        'E_BUDGET_EXCEEDED',
        `Planned eval runs (${totalPlannedRuns}) exceed maxRuns budget (${maxRuns}).`,
        {
          remediation: 'Narrow --case selection, reduce matrix variants, or raise --max-runs.',
          details: { plannedRuns: totalPlannedRuns, maxRuns }
        }
      )
    }

    assertEvalCommandsApprovedIfRequired(
      selectedCases,
      input.requireApprovedGates === true,
      input.approvedGateCommandHashes
    )

    const variantReports: TeamEvalVariantReport[] = []
    const allCaseResults: TeamEvalCaseResult[] = []

    for (const variant of variants) {
      const variantCases: TeamEvalCaseResult[] = []
      for (const evalCase of selectedCases) {
        const result = await executeEvalCaseInSandbox({
          projectDir: input.projectDir,
          evalCase,
          variant,
          roles: validated.roles,
          executor: input.executor,
          maxAutoRepairRounds: input.maxAutoRepairRounds ?? 1,
          signal: input.signal,
          now
        })
        variantCases.push(result)
        allCaseResults.push(result)
      }
      variantReports.push({
        variantId: variant.id,
        label: variant.label,
        roleBindings: variant.roleBindings,
        metrics: summarizeEvalCases(variantCases),
        cases: variantCases
      })
    }

    return {
      packId: validated.manifest.id,
      packVersion: validated.manifest.version,
      generatedAt: now(),
      variants: variantReports,
      summary: summarizeEvalCases(allCaseResults)
    }
  } finally {
    await extracted?.cleanup()
  }
}
