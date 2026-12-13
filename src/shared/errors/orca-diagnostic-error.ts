import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { stripAnsiEscapeSequences } from '../terminal/protocol/escape/ansi-escape-sequences'
import { toSafeDisplayLine } from '../text/display-text-safety'

export const ORCA_ERROR_CODES = [
  'E_AGENT_NOT_READY',
  'E_AGENT_AUTH_REQUIRED',
  'E_AGENDA_INVALID',
  'E_AGENDA_CYCLE',
  'E_GATE_FAILED',
  'E_GATE_TIMEOUT',
  'E_GATE_APPROVAL_STALE',
  'E_WORKSPACE_CONFLICT',
  'E_WORKSPACE_BOUNDARY',
  'E_HOST_OFFLINE',
  'E_BUDGET_EXCEEDED'
] as const

export type OrcaErrorCode = (typeof ORCA_ERROR_CODES)[number]
export type OrcaDiagnosticDetailValue = string | number | boolean
export type OrcaDiagnosticDetails = Record<string, OrcaDiagnosticDetailValue>

export type OrcaDiagnosticPayload = {
  code: OrcaErrorCode
  message: string
  remediation?: string
  details?: OrcaDiagnosticDetails
}

export type OrcaDiagnosticErrorOptions = {
  remediation?: string
  details?: OrcaDiagnosticDetails
  cause?: unknown
}

export type ClientDiagnosticFallback = {
  code?: OrcaErrorCode
  message?: string
  remediation?: string
}

export const OrcaErrorCodeSchema = lazyZodSchema(() => z.enum(ORCA_ERROR_CODES))

export const OrcaDiagnosticPayloadSchema = lazyZodSchema(() =>
  z.object({
    code: OrcaErrorCodeSchema,
    message: z.string().min(1),
    remediation: z.string().min(1).optional(),
    details: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional()
  })
)

const ORCA_ERROR_CODE_SET: ReadonlySet<string> = new Set(ORCA_ERROR_CODES)
const FORBIDDEN_DETAIL_KEYS = new Set(['__proto__', 'constructor', 'prototype', 'stack'])
const ERRNO_TO_CODE: Readonly<Record<string, OrcaErrorCode>> = {
  ECONNREFUSED: 'E_HOST_OFFLINE',
  ECONNRESET: 'E_HOST_OFFLINE',
  EHOSTUNREACH: 'E_HOST_OFFLINE',
  ENETUNREACH: 'E_HOST_OFFLINE',
  ENOTFOUND: 'E_HOST_OFFLINE',
  ETIMEDOUT: 'E_GATE_TIMEOUT',
  EACCES: 'E_WORKSPACE_BOUNDARY',
  EPERM: 'E_WORKSPACE_BOUNDARY'
}
const INTERNAL_BUG_CTORS = [TypeError, ReferenceError, RangeError, SyntaxError, URIError, EvalError]
const NESTED_ERROR_KEYS = ['diagnostic', 'data', 'cause'] as const

const MAX_CLIENT_MESSAGE_LENGTH = 320
const MAX_DETAIL_VALUE_LENGTH = 160
const MAX_CAUSE_DEPTH = 4

const STACK_FRAME_LINE_PATTERN =
  /^\s*(?:at\s+(?:async\s+)?(?:[\w$.<>[\]]+\s*\(|(?:node:|file:\/\/|https?:\/\/|\/|[A-Za-z]:\\)|[A-Z][\w$]*\.[A-Za-z0-9_$.]+)|[\w$.<>[\]]*@(?:node:|file:\/\/|https?:\/\/|\/)|Caused by:)/
const INLINE_STACK_SUFFIX_PATTERN =
  /\s+at\s+(?:async\s+)?(?:[\w$.<>[\]]+\s*\([^)]*:\d+[^)]*\)|[A-Z][\w$]*\.[A-Za-z0-9_$.]+(?:\s*\([^)]*\))?|[A-Z][\w$]*(?:\.\.\.|\u2026)|(?:node:|file:\/\/)[^\s]*|(?:\/|[A-Za-z]:\\)[^\s:]+:\d+(?::\d+)?).*$/
const LEADING_ERROR_PREFIX_PATTERN =
  /^(?:(?:Error|TypeError|RangeError|ReferenceError|SyntaxError|URIError|EvalError):\s*)+/

export const DEFAULT_ORCA_DIAGNOSTIC_MESSAGES: Readonly<Record<OrcaErrorCode, string>> = {
  E_AGENT_NOT_READY: 'Agent CLI is not ready on this host.',
  E_AGENT_AUTH_REQUIRED: 'Agent CLI requires authentication before running.',
  E_AGENDA_INVALID: 'Agenda structure is invalid.',
  E_AGENDA_CYCLE: 'Agenda contains a circular task dependency.',
  E_GATE_FAILED: 'Verification gate failed.',
  E_GATE_TIMEOUT: 'Verification gate timed out.',
  E_GATE_APPROVAL_STALE: 'Approval no longer matches the current workspace revision.',
  E_WORKSPACE_CONFLICT: 'Workspace has conflicting changes.',
  E_WORKSPACE_BOUNDARY: 'Operation targets a path outside the workspace boundary.',
  E_HOST_OFFLINE: 'Target execution host is offline.',
  E_BUDGET_EXCEEDED: 'Execution budget limit was exceeded.'
}

export const DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS: Readonly<Record<OrcaErrorCode, string>> = {
  E_AGENT_NOT_READY: 'Install the required agent CLI and re-run agent probe.',
  E_AGENT_AUTH_REQUIRED: 'Sign in to the agent CLI in your terminal, then retry.',
  E_AGENDA_INVALID: 'Fix the agenda format and resubmit for confirmation.',
  E_AGENDA_CYCLE: 'Remove the circular dependency between agenda items and resubmit.',
  E_GATE_FAILED: 'Inspect the gate output log, resolve the failure, and re-run verification.',
  E_GATE_TIMEOUT: 'Inspect the timed-out gate log, reduce runtime or raise the timeout, and retry.',
  E_GATE_APPROVAL_STALE: 'Re-run verification on the latest workspace state and approve again.',
  E_WORKSPACE_CONFLICT: 'Resolve conflicting edits or sync with the target branch before retrying.',
  E_WORKSPACE_BOUNDARY: 'Restrict file operations to paths inside the assigned workspace root.',
  E_HOST_OFFLINE: 'Reconnect the target host or switch to an online host, then retry.',
  E_BUDGET_EXCEEDED: 'Increase the configured budget or narrow the task scope before retrying.'
}

export function isOrcaErrorCode(value: unknown): value is OrcaErrorCode {
  return typeof value === 'string' && ORCA_ERROR_CODE_SET.has(value)
}

function sanitizeDiagnosticText(raw: string, maxLength = MAX_CLIENT_MESSAGE_LENGTH): string {
  const keptLines: string[] = []
  for (const line of stripAnsiEscapeSequences(raw).split(/\r?\n/)) {
    if (STACK_FRAME_LINE_PATTERN.test(line)) {
      break
    }
    const trimmed = line.trim()
    if (trimmed) {
      keptLines.push(trimmed)
    }
  }
  const safe = toSafeDisplayLine(
    keptLines
      .join(' ')
      .replace(INLINE_STACK_SUFFIX_PATTERN, '')
      .replace(LEADING_ERROR_PREFIX_PATTERN, '')
  )
  return safe.length <= maxLength ? safe : `${safe.slice(0, maxLength - 1).trimEnd()}…`
}

function sanitizeDiagnosticDetails(details: unknown): OrcaDiagnosticDetails | undefined {
  if (typeof details !== 'object' || details === null || Array.isArray(details)) {
    return undefined
  }
  const clean: OrcaDiagnosticDetails = {}
  let count = 0
  for (const [key, value] of Object.entries(details)) {
    if (!key || FORBIDDEN_DETAIL_KEYS.has(key)) {
      continue
    }
    const sanitized =
      typeof value === 'string'
        ? sanitizeDiagnosticText(value, MAX_DETAIL_VALUE_LENGTH) || undefined
        : (typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean'
          ? value
          : undefined
    if (sanitized !== undefined) {
      clean[key] = sanitized
      count += 1
    }
  }
  return count > 0 ? clean : undefined
}

function readProperty(source: unknown, key: string): unknown {
  if (typeof source !== 'object' || source === null || !(key in source)) {
    return undefined
  }
  let current: unknown = source
  while (typeof current === 'object' && current !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key)
    if (descriptor) {
      return descriptor.get ? descriptor.get.call(source) : descriptor.value
    }
    current = Object.getPrototypeOf(current)
  }
  return undefined
}

function extractSpawnMissingBinary(error: unknown, rawMessage: string): string | undefined {
  const code = readProperty(error, 'code')
  const syscall = readProperty(error, 'syscall')
  if (code === 'ENOENT' && typeof syscall === 'string' && syscall.startsWith('spawn ')) {
    return syscall.slice('spawn '.length).trim() || undefined
  }
  return (
    /\bspawn\s+([^\s:]+)\s+(?:ENOENT|failed)\b/i.exec(rawMessage)?.[1] ??
    (code === 'ENOENT' || /\bENOENT\b/.test(rawMessage)
      ? /\bENOENT\b[^a-z0-9]*\bspawn\s+([^\s:]+)/i.exec(rawMessage)?.[1]
      : undefined)
  )
}

function inferFallbackErrorCode(error: unknown, rawMessage: string): OrcaErrorCode | undefined {
  const rawCode = readProperty(error, 'code')
  if (typeof rawCode === 'string' && Object.hasOwn(ERRNO_TO_CODE, rawCode)) {
    return ERRNO_TO_CODE[rawCode]
  }
  if (extractSpawnMissingBinary(error, rawMessage)) {
    return 'E_AGENT_NOT_READY'
  }
  return /\b(?:ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ECONNRESET)\b/.test(rawMessage)
    ? 'E_HOST_OFFLINE'
    : undefined
}

function extractStructuredPayload(
  value: unknown,
  seen: Set<unknown>,
  depth: number
): OrcaDiagnosticPayload | null {
  if (depth > MAX_CAUSE_DEPTH || typeof value !== 'object' || value === null || seen.has(value)) {
    return null
  }
  seen.add(value)
  if (value instanceof OrcaDiagnosticError) {
    return value.toPayload()
  }
  const code = readProperty(value, 'code')
  if (isOrcaErrorCode(code)) {
    const rawMessage = readProperty(value, 'message')
    const rawRemediation = readProperty(value, 'remediation')
    const message =
      (typeof rawMessage === 'string' ? sanitizeDiagnosticText(rawMessage) : '') ||
      DEFAULT_ORCA_DIAGNOSTIC_MESSAGES[code]
    const remediation =
      typeof rawRemediation === 'string'
        ? sanitizeDiagnosticText(rawRemediation) || undefined
        : undefined
    const details = sanitizeDiagnosticDetails(readProperty(value, 'details'))
    return {
      code,
      message,
      ...(remediation ? { remediation } : {}),
      ...(details ? { details } : {})
    }
  }
  for (const key of NESTED_ERROR_KEYS) {
    const nested = readProperty(value, key)
    const extracted =
      nested === undefined ? null : extractStructuredPayload(nested, seen, depth + 1)
    if (extracted) {
      return extracted
    }
  }
  return null
}

export class OrcaDiagnosticError extends Error {
  readonly code: OrcaErrorCode
  readonly remediation?: string
  readonly details?: Readonly<OrcaDiagnosticDetails>

  constructor(code: OrcaErrorCode, message: string, options: OrcaDiagnosticErrorOptions = {}) {
    super(
      sanitizeDiagnosticText(message) || DEFAULT_ORCA_DIAGNOSTIC_MESSAGES[code],
      options.cause !== undefined ? { cause: options.cause } : undefined
    )
    this.name = 'OrcaDiagnosticError'
    this.code = code
    this.remediation =
      options.remediation !== undefined
        ? sanitizeDiagnosticText(options.remediation) || undefined
        : undefined
    this.details = sanitizeDiagnosticDetails(options.details)
  }

  toPayload(): OrcaDiagnosticPayload {
    return {
      code: this.code,
      message: this.message,
      ...(this.remediation ? { remediation: this.remediation } : {}),
      ...(this.details ? { details: { ...this.details } } : {})
    }
  }

  static fromPayload(payload: OrcaDiagnosticPayload, cause?: unknown): OrcaDiagnosticError {
    return new OrcaDiagnosticError(payload.code, payload.message, {
      remediation: payload.remediation,
      details: payload.details,
      cause
    })
  }
}

/** Projects any internal failure into a stack-free, actionable client diagnostic payload. */
export function toClientDiagnostic(
  error: unknown,
  fallback: ClientDiagnosticFallback = {}
): OrcaDiagnosticPayload {
  const fallbackRemediation = fallback.remediation
    ? sanitizeDiagnosticText(fallback.remediation) || undefined
    : undefined
  const structured = extractStructuredPayload(error, new Set(), 0)
  if (structured) {
    return {
      ...structured,
      remediation:
        structured.remediation ??
        fallbackRemediation ??
        DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS[structured.code]
    }
  }

  const propMessage = readProperty(error, 'message')
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : typeof propMessage === 'string'
          ? propMessage
          : ''
  const code = fallback.code ?? inferFallbackErrorCode(error, rawMessage) ?? 'E_AGENT_NOT_READY'
  const fallbackMessage =
    (fallback.message ? sanitizeDiagnosticText(fallback.message) : '') ||
    DEFAULT_ORCA_DIAGNOSTIC_MESSAGES[code]
  const missingBinary = extractSpawnMissingBinary(error, rawMessage)
  const isInternalBug = INTERNAL_BUG_CTORS.some((Ctor) => error instanceof Ctor)
  const message = isInternalBug
    ? fallbackMessage
    : missingBinary && !fallback.message
      ? `Required CLI "${toSafeDisplayLine(missingBinary)}" was not found.`
      : sanitizeDiagnosticText(rawMessage) || fallbackMessage

  return {
    code,
    message,
    remediation: fallbackRemediation ?? DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS[code]
  }
}
