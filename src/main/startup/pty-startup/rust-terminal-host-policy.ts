import { isBunStandaloneRuntime } from '../../../shared/runtime/bun-compiled-executable'
import { markRustPtyHostDisabledAfterFailure } from '../../pty/rust-pty-host/pty-backend'
import {
  resolveRustPtyHostBinaryCandidates,
  resolveRustTerminalHostEnvPolicy
} from '../../pty/rust-pty-host/rust-pty-binary-path'
import { RustPtyHostClient } from '../../pty/rust-pty-host/rust-pty-host-client'
import {
  trackRustNativeDaemonLaunch,
  type RustNativeDaemonLaunchProps
} from '../../telemetry/rust-native-daemon-telemetry'

const DEFAULT_PREFLIGHT_TIMEOUT_MS = 3_000

export type RustTerminalHostProbeOutcome =
  | { ok: true }
  | { ok: false; reason: 'spawn_error' | 'startup_timeout'; detail: string }

export type RustTerminalHostPreflightResult =
  | {
      backend: 'rust'
      outcome: 'launched'
      reason: 'ok'
      binaryPath: string
      envSource: 'default' | 'standalone_bun'
    }
  | {
      backend: 'node'
      outcome: 'fallback_node'
      reason:
        | 'disabled_env'
        | 'binary_missing'
        | 'spawn_error'
        | 'startup_timeout'
        | 'disabled_after_failure'
      detail: string
      attemptedBinaries: string[]
      envVar?: 'ORCA_USE_NODE_DAEMON' | 'ORCA_USE_RUST_DAEMON' | 'ORCA_USE_RUST_PTY_HOST'
    }

export type RustTerminalHostPreflightDeps = {
  env?: NodeJS.ProcessEnv
  standaloneBun?: boolean
  timeoutMs?: number
  signal?: AbortSignal
  findCandidateBinaries?: () => Promise<string[]>
  probeBinary?: (
    binaryPath: string,
    timeoutMs: number,
    signal?: AbortSignal
  ) => Promise<RustTerminalHostProbeOutcome>
  trackTelemetry?: (props: RustNativeDaemonLaunchProps) => void
  logWarning?: (message: string) => void
  onFallback?: (detail: string) => void
}

let lastPreflightResult: RustTerminalHostPreflightResult | null = null
let disabledAfterFailure = false

export function getLastRustTerminalHostPreflight(): RustTerminalHostPreflightResult | null {
  return lastPreflightResult
}

export function resetRustTerminalHostPreflightStateForTest(): void {
  lastPreflightResult = null
  disabledAfterFailure = false
}

function classifyProbeError(error: unknown): 'startup_timeout' | 'spawn_error' {
  const message = error instanceof Error ? error.message : String(error)
  return /timed out|abort/i.test(message) ? 'startup_timeout' : 'spawn_error'
}

export async function defaultProbeRustTerminalHostBinary(
  binaryPath: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<RustTerminalHostProbeOutcome> {
  if (signal?.aborted) {
    return { ok: false, reason: 'startup_timeout', detail: 'preflight aborted before spawn' }
  }
  let client: RustPtyHostClient | null = null
  const onAbort = (): void => {
    void client?.shutdown().catch(() => {})
  }
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    client = new RustPtyHostClient(binaryPath, () => {})
    const healthy = await client.ping(timeoutMs)
    if (!healthy) {
      return {
        ok: false,
        reason: 'spawn_error',
        detail: `orca-terminal-host handshake returned unhealthy (${binaryPath})`
      }
    }
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      reason: classifyProbeError(error),
      detail: error instanceof Error ? error.message : String(error)
    }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    if (client) {
      await client.shutdown().catch(() => {})
    }
  }
}

/**
 * Selects the default Rust `orca-terminal-host` PTY backend when present and healthy,
 * honoring `ORCA_USE_NODE_DAEMON=1` (and legacy `ORCA_USE_RUST_DAEMON=0` / `ORCA_USE_RUST_PTY_HOST=0`)
 * and automatically falling back to the Node PTY host with low-cardinality diagnostics on failure.
 */
export async function preflightRustTerminalHost(
  deps: RustTerminalHostPreflightDeps = {}
): Promise<RustTerminalHostPreflightResult> {
  const env = deps.env ?? process.env
  const standaloneBun = deps.standaloneBun ?? isBunStandaloneRuntime()
  const timeoutMs = deps.timeoutMs ?? DEFAULT_PREFLIGHT_TIMEOUT_MS
  const findCandidateBinaries =
    deps.findCandidateBinaries ?? (() => resolveRustPtyHostBinaryCandidates())
  const probeBinary = deps.probeBinary ?? defaultProbeRustTerminalHostBinary
  const trackTelemetry = deps.trackTelemetry ?? trackRustNativeDaemonLaunch
  const logWarning = deps.logWarning ?? ((message: string) => console.warn(message))
  const onFallback = deps.onFallback ?? markRustPtyHostDisabledAfterFailure

  const envPolicy = resolveRustTerminalHostEnvPolicy(env, standaloneBun)
  if (!envPolicy.enabled) {
    const detail = `${envPolicy.envVar}=${env[envPolicy.envVar] ?? ''} opted out of Rust terminal host`
    logWarning(
      `[pty-startup] Rust orca-terminal-host disabled (${detail}); using Node PTY host fallback.`
    )
    trackTelemetry({
      daemon: 'terminal_host',
      outcome: 'fallback_node',
      reason: 'disabled_env'
    })
    lastPreflightResult = {
      backend: 'node',
      outcome: 'fallback_node',
      reason: 'disabled_env',
      detail,
      attemptedBinaries: [],
      envVar: envPolicy.envVar
    }
    return lastPreflightResult
  }

  if (disabledAfterFailure && !standaloneBun) {
    const detail = 'Rust orca-terminal-host disabled after earlier preflight failure'
    trackTelemetry({
      daemon: 'terminal_host',
      outcome: 'fallback_node',
      reason: 'disabled_after_failure'
    })
    lastPreflightResult = {
      backend: 'node',
      outcome: 'fallback_node',
      reason: 'disabled_after_failure',
      detail,
      attemptedBinaries: []
    }
    return lastPreflightResult
  }

  let candidates: string[]
  try {
    candidates = await findCandidateBinaries()
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    candidates = []
    logWarning(`[pty-startup] Failed to discover orca-terminal-host binary: ${detail}`)
  }

  if (candidates.length === 0) {
    const detail = 'No executable orca-terminal-host binary found'
    logWarning(
      '[pty-startup] orca-terminal-host binary not found; automatically falling back to Node PTY host.'
    )
    trackTelemetry({
      daemon: 'terminal_host',
      outcome: 'fallback_node',
      reason: 'binary_missing'
    })
    lastPreflightResult = {
      backend: 'node',
      outcome: 'fallback_node',
      reason: 'binary_missing',
      detail,
      attemptedBinaries: []
    }
    return lastPreflightResult
  }

  let lastReason: 'spawn_error' | 'startup_timeout' = 'spawn_error'
  let lastDetail = 'orca-terminal-host handshake failed'

  for (const binaryPath of candidates) {
    if (deps.signal?.aborted) {
      lastReason = 'startup_timeout'
      lastDetail = 'startup preflight aborted'
      break
    }
    let outcome: RustTerminalHostProbeOutcome
    try {
      outcome = await probeBinary(binaryPath, timeoutMs, deps.signal)
    } catch (error) {
      outcome = {
        ok: false,
        reason: classifyProbeError(error),
        detail: error instanceof Error ? error.message : String(error)
      }
    }
    if (outcome.ok) {
      trackTelemetry({ daemon: 'terminal_host', outcome: 'launched', reason: 'ok' })
      lastPreflightResult = {
        backend: 'rust',
        outcome: 'launched',
        reason: 'ok',
        binaryPath,
        envSource: envPolicy.source
      }
      return lastPreflightResult
    }
    lastReason = outcome.reason
    lastDetail = outcome.detail
  }

  if (!standaloneBun) {
    disabledAfterFailure = true
    onFallback(lastDetail)
  }
  logWarning(
    `[pty-startup] orca-terminal-host preflight failed (${lastReason}: ${lastDetail}); automatically falling back to Node PTY host.`
  )
  trackTelemetry({
    daemon: 'terminal_host',
    outcome: 'fallback_node',
    reason: lastReason
  })
  lastPreflightResult = {
    backend: 'node',
    outcome: 'fallback_node',
    reason: lastReason,
    detail: lastDetail,
    attemptedBinaries: candidates
  }
  return lastPreflightResult
}
