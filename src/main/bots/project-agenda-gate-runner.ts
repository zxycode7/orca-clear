import { stat } from 'node:fs/promises'
import type { GateExecutionReceipt, VerificationGate } from '../../shared/bots/project-agenda'
import { OrcaDiagnosticError, type OrcaErrorCode } from '../../shared/errors/orca-diagnostic-error'
import { resolveAgendaArtifactAbsolutePath, writeAgendaGateLog } from './project-agenda-artifacts'
import {
  clampGateSummary,
  executeCommandGate,
  executeFileExistsGate,
  executeSchemaCheckGate,
  executeVisualCheckGate,
  type GateExecutionOutcome
} from './project-agenda-gate-executors'

export type RunVerificationGateOptions = {
  gate: VerificationGate
  attempt: number
  workspacePath: string | undefined
  groupId: string
  planId: string
  itemId: string
  maxItemTimeoutMs?: number
  artifactBaseDir?: string
  maxLogBytes?: number
  signal?: AbortSignal
}

export type VerificationGateRunResult = {
  receipt: GateExecutionReceipt
  logAbsolutePath?: string
  errorCode?: OrcaErrorCode
}

export type RunItemVerificationGatesOptions = Omit<RunVerificationGateOptions, 'gate'> & {
  gates: readonly VerificationGate[]
}

export type ItemVerificationGatesResult = {
  allRequiredPassed: boolean
  receipts: GateExecutionReceipt[]
  failedRequiredReceipts: GateExecutionReceipt[]
  logAbsolutePaths: Map<string, string>
}

async function ensureWorkspaceDirectory(workspacePath: string | undefined): Promise<string> {
  if (!workspacePath?.trim()) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Task workspace path is unavailable for gate execution.'
    )
  }
  const info = await stat(workspacePath).catch(() => null)
  if (!info?.isDirectory()) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Task workspace directory does not exist on this host.'
    )
  }
  return workspacePath
}

async function dispatchGateKind(
  options: RunVerificationGateOptions,
  workspacePath: string
): Promise<GateExecutionOutcome> {
  const { gate } = options
  if (gate.kind === 'command') {
    if (!gate.command?.trim()) {
      throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Command gate "${gate.id}" has no command.`)
    }
    return executeCommandGate({
      gate,
      attempt: options.attempt,
      workspacePath,
      command: gate.command,
      maxItemTimeoutMs: options.maxItemTimeoutMs,
      maxLogBytes: options.maxLogBytes,
      signal: options.signal
    })
  }
  if (gate.kind === 'file-exists') {
    return executeFileExistsGate(gate, workspacePath)
  }
  if (gate.kind === 'schema-check') {
    return executeSchemaCheckGate(gate, workspacePath)
  }
  return executeVisualCheckGate({
    gate,
    attempt: options.attempt,
    workspacePath,
    maxItemTimeoutMs: options.maxItemTimeoutMs,
    maxLogBytes: options.maxLogBytes,
    signal: options.signal
  })
}

export async function runVerificationGate(
  options: RunVerificationGateOptions
): Promise<VerificationGateRunResult> {
  const { gate, attempt } = options
  const startedAt = Date.now()
  if (gate.disabled) {
    return {
      receipt: {
        gateId: gate.id,
        attempt,
        status: 'skipped',
        durationMs: 0,
        summary: 'Gate disabled before confirmation.',
        finishedAt: startedAt
      }
    }
  }

  let outcome: GateExecutionOutcome
  try {
    const workspacePath = await ensureWorkspaceDirectory(options.workspacePath)
    outcome = await dispatchGateKind(options, workspacePath)
  } catch (error) {
    const errorCode: OrcaErrorCode =
      error instanceof OrcaDiagnosticError ? error.code : 'E_GATE_FAILED'
    const summary = clampGateSummary(
      error instanceof OrcaDiagnosticError
        ? `[${error.code}] ${error.message}`
        : error instanceof Error
          ? error.message
          : String(error)
    )
    outcome = {
      status: 'failed',
      errorCode,
      summary,
      logText: `gate: ${gate.id}\nkind: ${gate.kind}\nerror: ${summary}\n`
    }
  }

  const finishedAt = Date.now()
  const logLocation = await writeAgendaGateLog({
    groupId: options.groupId,
    planId: options.planId,
    itemId: options.itemId,
    gateId: gate.id,
    attempt,
    content: outcome.logText || outcome.summary,
    artifactBaseDir: options.artifactBaseDir,
    maxBytes: options.maxLogBytes
  })

  return {
    receipt: {
      gateId: gate.id,
      attempt,
      status: outcome.status,
      ...(outcome.exitCode !== undefined ? { exitCode: outcome.exitCode } : {}),
      durationMs: Math.max(0, finishedAt - startedAt),
      summary: clampGateSummary(outcome.summary),
      logArtifactPath: logLocation.relativePath,
      ...(outcome.outputArtifacts?.length ? { outputArtifacts: outcome.outputArtifacts } : {}),
      finishedAt
    },
    logAbsolutePath: logLocation.absolutePath,
    ...(outcome.errorCode ? { errorCode: outcome.errorCode } : {})
  }
}

export async function runItemVerificationGates(
  options: RunItemVerificationGatesOptions
): Promise<ItemVerificationGatesResult> {
  const receipts: GateExecutionReceipt[] = []
  const failedRequiredReceipts: GateExecutionReceipt[] = []
  const logAbsolutePaths = new Map<string, string>()

  for (const gate of options.gates) {
    const outcome = await runVerificationGate({ ...options, gate })
    receipts.push(outcome.receipt)
    if (outcome.logAbsolutePath) {
      logAbsolutePaths.set(gate.id, outcome.logAbsolutePath)
    }
    if (!gate.disabled && gate.required && outcome.receipt.status !== 'passed') {
      failedRequiredReceipts.push(outcome.receipt)
    }
  }

  return {
    allRequiredPassed: failedRequiredReceipts.length === 0,
    receipts,
    failedRequiredReceipts,
    logAbsolutePaths
  }
}

export function formatFailedGatesBlocker(
  gates: readonly VerificationGate[],
  failedReceipts: readonly GateExecutionReceipt[],
  artifactBaseDir?: string
): string {
  const gateById = new Map(gates.map((gate) => [gate.id, gate]))
  return failedReceipts
    .map((receipt) => {
      const label = gateById.get(receipt.gateId)?.label ?? receipt.gateId
      const exitPart = receipt.exitCode !== undefined ? ` exit=${receipt.exitCode}` : ''
      const logPart = receipt.logArtifactPath
        ? ` log=${resolveAgendaArtifactAbsolutePath(receipt.logArtifactPath, artifactBaseDir)}`
        : ''
      return `[${receipt.gateId}] ${label} (${receipt.status}${exitPart}): ${receipt.summary}${logPart}`
    })
    .join('\n')
    .slice(0, 1200)
}
