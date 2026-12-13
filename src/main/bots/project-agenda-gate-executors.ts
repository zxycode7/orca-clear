import { readFile, stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { runProcess } from '@orca/process-host'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import { windowsSystem32Binary } from '@orca/process-host/windows-system-binary'
import type { GateExecutionReceipt, VerificationGate } from '../../shared/bots/project-agenda'
import { OrcaDiagnosticError, type OrcaErrorCode } from '../../shared/errors/orca-diagnostic-error'
import { stripAnsiEscapeSequences } from '../../shared/terminal/protocol/escape/ansi-escape-sequences'
import { MAX_GATE_LOG_BYTES, resolveWorkspaceScopedPath } from './project-agenda-artifacts'
import { validateJsonAgainstSchema } from './project-agenda-schema-validator'

const MAX_SUMMARY_CHARS = 1200
const DEFAULT_GATE_TIMEOUT_MS = 120_000
const MAX_GATE_TIMEOUT_MS = 900_000

export type GateExecutionOutcome = {
  status: GateExecutionReceipt['status']
  exitCode?: number
  summary: string
  logText: string
  outputArtifacts?: string[]
  errorCode?: OrcaErrorCode
}

export type GateCommandExecutionInput = {
  gate: VerificationGate
  attempt: number
  workspacePath: string
  command: string
  maxItemTimeoutMs?: number
  maxLogBytes?: number
  signal?: AbortSignal
}

export function clampGateSummary(text: string): string {
  const clean = stripAnsiEscapeSequences(text).trim()
  return clean.length <= MAX_SUMMARY_CHARS ? clean : `${clean.slice(0, MAX_SUMMARY_CHARS - 1)}…`
}

function summarizeOutputTail(stdout: string, stderr: string): string {
  const combined = stripAnsiEscapeSequences(`${stderr}\n${stdout}`)
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
  if (combined.length === 0) {
    return ''
  }
  return combined.slice(-6).join(' | ').slice(0, 850)
}

function buildCommandProcessSpec(
  command: string,
  cwd: string,
  timeoutMs: number,
  maxOutputBytes: number,
  signal?: AbortSignal
): ProcessSpec {
  if (process.platform === 'win32') {
    return {
      program: windowsSystem32Binary('cmd.exe'),
      args: ['/d', '/s', '/c', command],
      cwd,
      timeoutMs,
      maxOutputBytes,
      windowsVerbatimArguments: true,
      terminationBarrier: true,
      ...(signal ? { signal } : {})
    }
  }
  return {
    program: '/bin/sh',
    args: ['-c', command],
    cwd,
    timeoutMs,
    maxOutputBytes,
    detached: true,
    terminationBarrier: true,
    ...(signal ? { signal } : {})
  }
}

function hasValidImageHeader(extension: string, bytes: Buffer): boolean {
  const ext = extension.toLowerCase()
  if (ext === '.png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    )
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  }
  if (ext === '.webp') {
    return (
      bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP'
    )
  }
  if (ext === '.svg') {
    return bytes.toString('utf8', 0, Math.min(bytes.length, 512)).includes('<svg')
  }
  return bytes.length > 0
}

export async function executeCommandGate(
  input: GateCommandExecutionInput
): Promise<GateExecutionOutcome> {
  const timeoutMs = Math.min(
    input.gate.timeoutMs ?? DEFAULT_GATE_TIMEOUT_MS,
    input.maxItemTimeoutMs ?? MAX_GATE_TIMEOUT_MS
  )
  const spec = buildCommandProcessSpec(
    input.command,
    input.workspacePath,
    timeoutMs,
    input.maxLogBytes ?? MAX_GATE_LOG_BYTES,
    input.signal
  )
  const result = await runProcess(spec, 'tail')
  const logText = [
    `gate: ${input.gate.id} (${input.gate.label})`,
    `kind: ${input.gate.kind}`,
    `attempt: ${input.attempt}`,
    `cwd: ${input.workspacePath}`,
    `command: ${input.command}`,
    `timedOut: ${String(result.timedOut)}`,
    `exitCode: ${result.code === null ? 'null' : String(result.code)}`,
    `signal: ${result.signal ?? 'none'}`,
    '',
    '--- STDOUT ---',
    result.stdout,
    '',
    '--- STDERR ---',
    result.stderr
  ].join('\n')

  const tail = summarizeOutputTail(result.stdout, result.stderr)
  if (result.timedOut) {
    return {
      status: 'timed-out',
      summary: clampGateSummary(
        `Gate "${input.gate.label}" timed out after ${timeoutMs}ms.${tail ? ` ${tail}` : ''}`
      ),
      logText,
      errorCode: 'E_GATE_TIMEOUT'
    }
  }
  if (result.code === 0) {
    return {
      status: 'passed',
      exitCode: 0,
      summary: clampGateSummary(
        `Gate "${input.gate.label}" passed (exit 0).${tail ? ` ${tail}` : ''}`
      ),
      logText
    }
  }
  return {
    status: 'failed',
    exitCode: result.code ?? 1,
    summary: clampGateSummary(
      `Gate "${input.gate.label}" failed (exit ${result.code ?? 'null'}).${tail ? ` ${tail}` : ''}`
    ),
    logText,
    errorCode: 'E_GATE_FAILED'
  }
}

export async function executeFileExistsGate(
  gate: VerificationGate,
  workspacePath: string
): Promise<GateExecutionOutcome> {
  if (!gate.targetPath?.trim()) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `File-exists gate "${gate.id}" requires targetPath.`
    )
  }
  const scoped = await resolveWorkspaceScopedPath(workspacePath, gate.targetPath, 'targetPath')
  const info = await stat(scoped.absolutePath).catch(() => null)
  if (info && (info.isFile() || info.isDirectory())) {
    const summary = `Verified path exists: ${scoped.relativePath}`
    return {
      status: 'passed',
      summary,
      outputArtifacts: [scoped.relativePath],
      logText: `gate: ${gate.id}\nkind: file-exists\npath: ${scoped.relativePath}\nresult: passed\n`
    }
  }
  const summary = `Required path not found in workspace: ${scoped.relativePath}`
  return {
    status: 'failed',
    errorCode: 'E_GATE_FAILED',
    summary,
    logText: `gate: ${gate.id}\nkind: file-exists\npath: ${scoped.relativePath}\nresult: failed\n${summary}\n`
  }
}

export async function executeSchemaCheckGate(
  gate: VerificationGate,
  workspacePath: string
): Promise<GateExecutionOutcome> {
  if (!gate.targetPath?.trim() || !gate.schemaPath?.trim()) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Schema-check gate "${gate.id}" requires targetPath and schemaPath.`
    )
  }
  const target = await resolveWorkspaceScopedPath(workspacePath, gate.targetPath, 'targetPath')
  const schema = await resolveWorkspaceScopedPath(workspacePath, gate.schemaPath, 'schemaPath')
  const [targetRaw, schemaRaw] = await Promise.all([
    readFile(target.absolutePath, 'utf8'),
    readFile(schema.absolutePath, 'utf8')
  ])
  const errors = validateJsonAgainstSchema(JSON.parse(targetRaw), JSON.parse(schemaRaw))
  const logText = `gate: ${gate.id}\nkind: schema-check\ntarget: ${target.relativePath}\nschema: ${schema.relativePath}\nerrors:\n${errors.join('\n') || '(none)'}\n`
  if (errors.length === 0) {
    return {
      status: 'passed',
      summary: `Schema check passed: ${target.relativePath} conforms to ${schema.relativePath}.`,
      outputArtifacts: [target.relativePath],
      logText
    }
  }
  return {
    status: 'failed',
    errorCode: 'E_GATE_FAILED',
    summary: clampGateSummary(
      `Schema check failed (${errors.length} issue(s)): ${errors.join('; ')}`
    ),
    logText
  }
}

export async function executeVisualCheckGate(
  input: Omit<GateCommandExecutionInput, 'command'>
): Promise<GateExecutionOutcome> {
  const { gate, workspacePath } = input
  let outcome: GateExecutionOutcome = { status: 'passed', summary: '', logText: '' }
  if (gate.command?.trim()) {
    outcome = await executeCommandGate({ ...input, command: gate.command })
    if (outcome.status !== 'passed') {
      return outcome
    }
  }
  if (!gate.targetPath?.trim()) {
    return outcome
  }
  const target = await resolveWorkspaceScopedPath(workspacePath, gate.targetPath, 'targetPath')
  const bytes = await readFile(target.absolutePath).catch(() => null)
  if (!bytes || !hasValidImageHeader(extname(target.absolutePath), bytes)) {
    return {
      ...outcome,
      status: 'failed',
      errorCode: 'E_GATE_FAILED',
      summary: `Visual check artifact missing or invalid: ${target.relativePath}`,
      logText: `${outcome.logText}\nvisual-artifact: FAILED (${target.relativePath})\n`
    }
  }
  return {
    ...outcome,
    status: 'passed',
    outputArtifacts: [target.relativePath],
    summary:
      outcome.summary ||
      `Visual check artifact verified: ${target.relativePath} (${bytes.length} bytes)`,
    logText: `${outcome.logText}\nvisual-artifact: OK (${target.relativePath}, ${bytes.length} bytes)\n`
  }
}
