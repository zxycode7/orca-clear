import { constants as fsConstants } from 'node:fs'
import { access } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { isBunStandaloneRuntime } from '../../../shared/runtime/bun-compiled-executable'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot,
  resolveEntryScriptDir,
  type WorkerEntryLayout
} from '../../worker-threads/worker-thread-entry-path'

function binaryName(): string {
  return process.platform === 'win32' ? 'orca-terminal-host.exe' : 'orca-terminal-host'
}

function platformArchVariants(): string[] {
  const base = `${process.platform}-${process.arch}`
  if (process.platform === 'linux') {
    return [`${base}-glibc`, `${base}-musl`, base]
  }
  return [base]
}

export function rustPtyHostCandidates(
  layout: WorkerEntryLayout = currentWorkerEntryLayout(__dirname)
): string[] {
  const binName = binaryName()
  const execDir = dirname(process.execPath)
  const scriptDir = resolveEntryScriptDir()
  const envBin = process.env.ORCA_TERMINAL_HOST_BIN?.trim()
  // Never resolve relative to process.cwd(): a cloned repo could plant native/orca-terminal-host/...
  const checkoutRoot = resolveDevCheckoutRoot(layout)
  const devCandidates = checkoutRoot
    ? [
        ...platformArchVariants().map((variant) =>
          join(checkoutRoot, 'native/orca-terminal-host/.build', variant, binName)
        ),
        join(checkoutRoot, 'native/orca-terminal-host/target/release', binName)
      ]
    : []

  const normalizedExecDir = execDir.replaceAll('\\', '/')
  const normalizedModuleDir = layout.moduleDir.replaceAll('\\', '/')
  // Never probe relative to /tmp (e.g. AppImage /tmp/.mount_*/orca -> /tmp/Resources/...).
  const macHelperBundleCandidates =
    process.platform === 'darwin' && normalizedExecDir.endsWith('/Contents/MacOS')
      ? [resolve(execDir, '../Resources/daemon/bin', binName)]
      : []
  const appImageGenCandidates =
    process.platform === 'linux' && normalizedExecDir.endsWith('/resources/node-runtime/bin')
      ? [resolve(execDir, '../../bin', binName)]
      : []
  const moduleOutMainDir = normalizedModuleDir.endsWith('/out/main/chunks')
    ? dirname(layout.moduleDir)
    : normalizedModuleDir.endsWith('/out/main')
      ? layout.moduleDir
      : null
  const moduleRelativeCandidates = moduleOutMainDir
    ? [
        resolve(moduleOutMainDir, '../../bin', binName),
        resolve(moduleOutMainDir, '../../../bin', binName)
      ]
    : []

  const candidates = [
    ...(envBin && isAbsolute(envBin) ? [envBin] : []),
    ...(layout.resourcesPath
      ? [
          join(layout.resourcesPath, 'daemon', 'bin', binName),
          join(layout.resourcesPath, 'bin', binName)
        ]
      : []),
    ...macHelperBundleCandidates,
    ...appImageGenCandidates,
    ...moduleRelativeCandidates,
    ...(scriptDir ? [join(scriptDir, 'bin', binName), join(scriptDir, binName)] : []),
    join(execDir, 'bin', binName),
    join(execDir, binName),
    ...devCandidates
  ]

  return [...new Set(candidates)]
}

export type RustTerminalHostEnvDecision =
  | {
      enabled: true
      source: 'standalone_bun' | 'default'
    }
  | {
      enabled: false
      source: 'node_daemon_override' | 'legacy_rust_daemon_disable' | 'legacy_rust_pty_host_disable'
      envVar: 'ORCA_USE_NODE_DAEMON' | 'ORCA_USE_RUST_DAEMON' | 'ORCA_USE_RUST_PTY_HOST'
    }

/**
 * Rust `orca-terminal-host` is the default PTY host across macOS, Linux, and Windows.
 * `ORCA_USE_NODE_DAEMON=1` is the explicit emergency fallback switch; legacy `ORCA_USE_RUST_DAEMON=0`
 * and `ORCA_USE_RUST_PTY_HOST=0` remain honored for backward compatibility.
 */
export function resolveRustTerminalHostEnvPolicy(
  env: NodeJS.ProcessEnv = process.env,
  standaloneBun: boolean = isBunStandaloneRuntime()
): RustTerminalHostEnvDecision {
  if (standaloneBun) {
    return { enabled: true, source: 'standalone_bun' }
  }
  if (env.ORCA_USE_NODE_DAEMON === '1') {
    return { enabled: false, source: 'node_daemon_override', envVar: 'ORCA_USE_NODE_DAEMON' }
  }
  if (env.ORCA_USE_RUST_DAEMON === '0') {
    return {
      enabled: false,
      source: 'legacy_rust_daemon_disable',
      envVar: 'ORCA_USE_RUST_DAEMON'
    }
  }
  if (env.ORCA_USE_RUST_PTY_HOST === '0') {
    return {
      enabled: false,
      source: 'legacy_rust_pty_host_disable',
      envVar: 'ORCA_USE_RUST_PTY_HOST'
    }
  }
  return { enabled: true, source: 'default' }
}

export function isRustPtyHostDisabledByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return !resolveRustTerminalHostEnvPolicy(env).enabled
}

export async function resolveRustPtyHostBinaryCandidates(
  layout?: WorkerEntryLayout
): Promise<string[]> {
  if (isRustPtyHostDisabledByEnv()) {
    return []
  }
  const mode = process.platform === 'win32' ? fsConstants.F_OK : fsConstants.X_OK
  const found: string[] = []
  for (const candidate of rustPtyHostCandidates(layout)) {
    try {
      await access(candidate, mode)
      found.push(candidate)
    } catch {
      // Try next candidate.
    }
  }
  return found
}

export async function resolveRustPtyHostBinary(layout?: WorkerEntryLayout): Promise<string | null> {
  const candidates = await resolveRustPtyHostBinaryCandidates(layout)
  return candidates[0] ?? null
}
