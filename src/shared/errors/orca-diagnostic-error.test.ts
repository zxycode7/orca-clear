import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS,
  ORCA_ERROR_CODES,
  OrcaDiagnosticError,
  OrcaDiagnosticPayloadSchema,
  OrcaErrorCodeSchema,
  toClientDiagnostic
} from './orca-diagnostic-error'

describe('OrcaErrorCodeSchema & OrcaDiagnosticPayloadSchema', () => {
  it('validates all defined semantic error codes and rejects unknown codes', () => {
    expect(ORCA_ERROR_CODES).toEqual([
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
    ])
    for (const code of ORCA_ERROR_CODES) {
      expect(OrcaErrorCodeSchema.parse(code)).toBe(code)
    }
    expect(OrcaErrorCodeSchema.safeParse('E_UNKNOWN').success).toBe(false)
  })

  it('validates structured diagnostic payloads and rejects malformed details or empty messages', () => {
    const valid = {
      code: 'E_GATE_FAILED',
      message: 'Typecheck gate exited with code 2.',
      remediation: 'Inspect the gate log and run `pnpm tc:node`.',
      details: { command: 'pnpm tc:node', exitCode: 2, cached: false }
    }
    expect(OrcaDiagnosticPayloadSchema.parse(valid)).toEqual(valid)
    expect(
      OrcaDiagnosticPayloadSchema.safeParse({ code: 'E_GATE_FAILED', message: '' }).success
    ).toBe(false)
    expect(
      OrcaDiagnosticPayloadSchema.safeParse({
        code: 'E_GATE_FAILED',
        message: 'Failed.',
        details: { nested: { secret: true } }
      }).success
    ).toBe(false)
  })
})

describe('OrcaDiagnosticError & toClientDiagnostic', () => {
  it('round-trips through toPayload/fromPayload and never exposes stack or cause to clients', () => {
    const cause = new Error(
      'Internal failure\n    at secretFn (/Users/dev/orca/src/main/internal.ts:91:14)'
    )
    const err = new OrcaDiagnosticError('E_GATE_FAILED', 'Verification gate failed (exit 1).', {
      remediation: 'Open the gate log and fix the failing check.',
      details: { command: 'pnpm tc:node', exitCode: 1 },
      cause
    })

    expect(err).toBeInstanceOf(Error)
    expect(err.name).toBe('OrcaDiagnosticError')
    expect(err.cause).toBe(cause)

    const payload = err.toPayload()
    expect(payload).toEqual({
      code: 'E_GATE_FAILED',
      message: 'Verification gate failed (exit 1).',
      remediation: 'Open the gate log and fix the failing check.',
      details: { command: 'pnpm tc:node', exitCode: 1 }
    })
    expect('stack' in payload).toBe(false)
    expect('cause' in payload).toBe(false)

    const restored = OrcaDiagnosticError.fromPayload(payload)
    expect(restored.toPayload()).toEqual(payload)

    const client = toClientDiagnostic(err)
    expect(OrcaDiagnosticPayloadSchema.parse(client)).toEqual(payload)
    const serialized = JSON.stringify(client)
    expect(serialized).not.toContain('secretFn')
    expect(serialized).not.toContain('/Users/dev/orca')
    expect(serialized).not.toContain('stack')
  })

  it('fills default actionable remediation when omitted on OrcaDiagnosticError', () => {
    const err = new OrcaDiagnosticError('E_HOST_OFFLINE', 'Host build-mac is unreachable.')
    expect(err.remediation).toBeUndefined()

    const client = toClientDiagnostic(err)
    expect(client).toEqual({
      code: 'E_HOST_OFFLINE',
      message: 'Host build-mac is unreachable.',
      remediation: DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS.E_HOST_OFFLINE
    })
  })

  it('strips stack frames and dangerous fields from wire-serialized diagnostic objects', () => {
    const wireError = {
      code: 'E_WORKSPACE_BOUNDARY',
      message:
        'Path escapes workspace root.\n    at assertWithinRoot (/app/src/main/fs.ts:48:11)\n    at async run (/app/src/main/runner.ts:12:5)',
      stack:
        'Error: Path escapes workspace root\n    at assertWithinRoot (/app/src/main/fs.ts:48:11)',
      details: {
        target: '../outside.txt',
        stack: 'forged stack',
        nested: { nope: true },
        badNumber: Number.NaN,
        line: 48
      }
    }

    const client = toClientDiagnostic(wireError)
    expect(client).toEqual({
      code: 'E_WORKSPACE_BOUNDARY',
      message: 'Path escapes workspace root.',
      remediation: DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS.E_WORKSPACE_BOUNDARY,
      details: { target: '../outside.txt', line: 48 }
    })
    expect(JSON.stringify(client)).not.toContain('assertWithinRoot')
  })

  it('projects raw spawn ENOENT and offline errors cleanly without leaking stack frames', () => {
    const spawnErr = Object.assign(
      new Error(
        'Error: ENOENT spawn codex failed at ChildProcess._handle.onexit (node:internal/child_process:285:19)\n    at onErrorNT (node:internal/child_process:483:16)'
      ),
      { code: 'ENOENT', syscall: 'spawn codex' }
    )
    const spawnClient = toClientDiagnostic(spawnErr)
    expect(spawnClient).toEqual({
      code: 'E_AGENT_NOT_READY',
      message: 'Required CLI "codex" was not found.',
      remediation: DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS.E_AGENT_NOT_READY
    })
    expect(JSON.stringify(spawnClient)).not.toContain('ChildProcess')
    expect(JSON.stringify(spawnClient)).not.toContain('node:internal')

    const offlineErr = Object.assign(
      new Error(
        'connect ECONNREFUSED 10.0.0.4:7788\n    at TCPConnectWrap.afterConnect (node:net:1605:16)'
      ),
      { code: 'ECONNREFUSED' }
    )
    const offlineClient = toClientDiagnostic(offlineErr)
    expect(offlineClient.code).toBe('E_HOST_OFFLINE')
    expect(offlineClient.message).toBe('connect ECONNREFUSED 10.0.0.4:7788')
    expect(offlineClient.remediation).toBe(DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS.E_HOST_OFFLINE)
    expect(JSON.stringify(offlineClient)).not.toContain('TCPConnectWrap')
  })

  it('hides internal runtime bug messages and handles cyclic causes safely', () => {
    const bug = new TypeError("Cannot read properties of undefined (reading 'privateApiKey')")
    const bugClient = toClientDiagnostic(bug, { code: 'E_GATE_FAILED' })
    expect(bugClient.code).toBe('E_GATE_FAILED')
    expect(bugClient.message).not.toContain('privateApiKey')
    expect(OrcaDiagnosticPayloadSchema.safeParse(bugClient).success).toBe(true)

    const cyclic: { message: string; cause?: unknown } = { message: 'Outer failure' }
    cyclic.cause = cyclic
    const cyclicClient = toClientDiagnostic(cyclic, { code: 'E_AGENDA_CYCLE' })
    expect(cyclicClient).toEqual({
      code: 'E_AGENDA_CYCLE',
      message: 'Outer failure',
      remediation: DEFAULT_ORCA_DIAGNOSTIC_REMEDIATIONS.E_AGENDA_CYCLE
    })
  })
})
