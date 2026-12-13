import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getLastRustTerminalHostPreflight,
  preflightRustTerminalHost,
  resetRustTerminalHostPreflightStateForTest
} from './rust-terminal-host-policy'

describe('preflightRustTerminalHost', () => {
  afterEach(() => {
    resetRustTerminalHostPreflightStateForTest()
  })

  it('selects Rust orca-terminal-host by default when a healthy binary is present', async () => {
    const telemetry: unknown[] = []
    const warnings: string[] = []
    const probeBinary = vi.fn(async () => ({ ok: true as const }))

    const result = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => ['/opt/orca/bin/orca-terminal-host'],
      probeBinary,
      trackTelemetry: (props) => telemetry.push(props),
      logWarning: (msg) => warnings.push(msg),
      onFallback: vi.fn()
    })

    expect(result).toEqual({
      backend: 'rust',
      outcome: 'launched',
      reason: 'ok',
      binaryPath: '/opt/orca/bin/orca-terminal-host',
      envSource: 'default'
    })
    expect(getLastRustTerminalHostPreflight()).toEqual(result)
    expect(probeBinary).toHaveBeenCalledTimes(1)
    expect(warnings).toEqual([])
    expect(telemetry).toEqual([{ daemon: 'terminal_host', outcome: 'launched', reason: 'ok' }])
  })

  it.each([
    [{ ORCA_USE_NODE_DAEMON: '1' }, 'ORCA_USE_NODE_DAEMON'],
    [{ ORCA_USE_RUST_DAEMON: '0' }, 'ORCA_USE_RUST_DAEMON'],
    [{ ORCA_USE_RUST_PTY_HOST: '0' }, 'ORCA_USE_RUST_PTY_HOST']
  ] as const)(
    'falls back to Node daemon when opted out via %o without probing binaries',
    async (env, expectedVar) => {
      const findCandidateBinaries = vi.fn(async () => ['/opt/orca/bin/orca-terminal-host'])
      const probeBinary = vi.fn(async () => ({ ok: true as const }))
      const telemetry: unknown[] = []
      const warnings: string[] = []

      const result = await preflightRustTerminalHost({
        env,
        standaloneBun: false,
        findCandidateBinaries,
        probeBinary,
        trackTelemetry: (props) => telemetry.push(props),
        logWarning: (msg) => warnings.push(msg),
        onFallback: vi.fn()
      })

      expect(result).toMatchObject({
        backend: 'node',
        outcome: 'fallback_node',
        reason: 'disabled_env',
        envVar: expectedVar,
        attemptedBinaries: []
      })
      expect(findCandidateBinaries).not.toHaveBeenCalled()
      expect(probeBinary).not.toHaveBeenCalled()
      expect(warnings).toHaveLength(1)
      expect(warnings[0]).toContain(expectedVar)
      expect(telemetry).toEqual([
        { daemon: 'terminal_host', outcome: 'fallback_node', reason: 'disabled_env' }
      ])
    }
  )

  it('keeps Rust enabled under standalone Bun even when ORCA_USE_NODE_DAEMON=1 is set', async () => {
    const result = await preflightRustTerminalHost({
      env: { ORCA_USE_NODE_DAEMON: '1', ORCA_USE_RUST_DAEMON: '0' },
      standaloneBun: true,
      findCandidateBinaries: async () => ['/srv/orcad/bin/orca-terminal-host'],
      probeBinary: async () => ({ ok: true }),
      trackTelemetry: vi.fn(),
      logWarning: vi.fn(),
      onFallback: vi.fn()
    })

    expect(result).toEqual({
      backend: 'rust',
      outcome: 'launched',
      reason: 'ok',
      binaryPath: '/srv/orcad/bin/orca-terminal-host',
      envSource: 'standalone_bun'
    })
  })

  it('falls back safely to Node when no orca-terminal-host binary is present', async () => {
    const telemetry: unknown[] = []
    const warnings: string[] = []

    const result = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => [],
      probeBinary: vi.fn(),
      trackTelemetry: (props) => telemetry.push(props),
      logWarning: (msg) => warnings.push(msg),
      onFallback: vi.fn()
    })

    expect(result).toMatchObject({
      backend: 'node',
      outcome: 'fallback_node',
      reason: 'binary_missing',
      attemptedBinaries: []
    })
    expect(warnings).toHaveLength(1)
    expect(telemetry).toEqual([
      { daemon: 'terminal_host', outcome: 'fallback_node', reason: 'binary_missing' }
    ])
  })

  it('falls back safely on startup/handshake failure and engages failure circuit breaker', async () => {
    const telemetry: unknown[] = []
    const warnings: string[] = []
    const onFallback = vi.fn()

    const first = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => ['/bad/orca-terminal-host'],
      probeBinary: async () => ({
        ok: false,
        reason: 'spawn_error',
        detail: 'EACCES blocked by host policy'
      }),
      trackTelemetry: (props) => telemetry.push(props),
      logWarning: (msg) => warnings.push(msg),
      onFallback
    })

    expect(first).toEqual({
      backend: 'node',
      outcome: 'fallback_node',
      reason: 'spawn_error',
      detail: 'EACCES blocked by host policy',
      attemptedBinaries: ['/bad/orca-terminal-host']
    })
    expect(onFallback).toHaveBeenCalledWith('EACCES blocked by host policy')
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('EACCES blocked by host policy')

    // Subsequent startup preflight immediately returns disabled_after_failure without re-probing.
    const probeAgain = vi.fn()
    const second = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => ['/bad/orca-terminal-host'],
      probeBinary: probeAgain,
      trackTelemetry: (props) => telemetry.push(props),
      logWarning: vi.fn(),
      onFallback
    })

    expect(second.backend).toBe('node')
    expect(second.reason).toBe('disabled_after_failure')
    expect(probeAgain).not.toHaveBeenCalled()
    expect(telemetry).toEqual([
      { daemon: 'terminal_host', outcome: 'fallback_node', reason: 'spawn_error' },
      { daemon: 'terminal_host', outcome: 'fallback_node', reason: 'disabled_after_failure' }
    ])
  })

  it('classifies handshake timeout as startup_timeout and fails over across candidate paths', async () => {
    const telemetry: unknown[] = []

    const timeoutResult = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => ['/slow/orca-terminal-host'],
      probeBinary: async () => {
        throw new Error('orca-terminal-host request ping timed out')
      },
      trackTelemetry: (props) => telemetry.push(props),
      logWarning: vi.fn(),
      onFallback: vi.fn()
    })

    expect(timeoutResult.backend).toBe('node')
    expect(timeoutResult.reason).toBe('startup_timeout')
    expect(telemetry[0]).toEqual({
      daemon: 'terminal_host',
      outcome: 'fallback_node',
      reason: 'startup_timeout'
    })

    resetRustTerminalHostPreflightStateForTest()

    const failoverResult = await preflightRustTerminalHost({
      env: {},
      standaloneBun: false,
      findCandidateBinaries: async () => [
        '/corrupt/orca-terminal-host',
        '/good/orca-terminal-host'
      ],
      probeBinary: async (bin) =>
        bin === '/good/orca-terminal-host'
          ? { ok: true }
          : { ok: false, reason: 'spawn_error', detail: 'bad executable' },
      trackTelemetry: vi.fn(),
      logWarning: vi.fn(),
      onFallback: vi.fn()
    })

    expect(failoverResult).toEqual({
      backend: 'rust',
      outcome: 'launched',
      reason: 'ok',
      binaryPath: '/good/orca-terminal-host',
      envSource: 'default'
    })
  })
})
