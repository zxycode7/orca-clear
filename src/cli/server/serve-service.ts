import { reenterPackagedElectron } from '../runtime/app-launch/packaged-cli-interpreter'
import { homedir } from 'node:os'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import { getOptionalServePort } from '../runtime/commands/serve-port-flag'
import { getOptionalServeBind } from '../runtime/commands/serve-bind-flag'
import type { ServeServiceSpec } from '../runtime/serve/supervision/serve-service-unit'
import {
  runServeServiceManager,
  type ServeServiceRun
} from '../../shared/remote-runtime/serve-supervisor/serve-service-unit-removal'
import {
  formatServeServiceInstall,
  formatServeServiceLogs,
  formatServeServiceRestart,
  formatServeServiceStatus
} from './serve-service-format'
import {
  installUnixServeService,
  readUnixServeServiceLogs,
  readUnixServeServiceStatus,
  restartUnixServeService,
  uninstallUnixServeService
} from './serve-service-unix'
import {
  installWindowsServeService,
  readWindowsServeServiceLogs,
  readWindowsServeServiceStatus,
  restartWindowsServeService,
  uninstallWindowsServeService,
  type ServeServiceLogsResult,
  type WindowsServeServiceManager,
  type WindowsServeServiceMode
} from './serve-service-windows'

export type ServeServiceDeps = {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  homeDir: string
  uid: number
  run: ServeServiceRun
  fileExists?: (candidate: string) => boolean
}

export type ServeServiceStatus = {
  installed: boolean
  manager: ServeServiceSpec['manager'] | WindowsServeServiceManager
  name: string
  unitPath: string
  /** Execution-boundary verdict for the supervisor: never guessed when the manager cannot answer. */
  verdict: 'live' | 'exited' | 'unverifiable'
  pid: number | null
  detail: string
  gaveUp: string | null
  mode?: WindowsServeServiceMode
  taskPath?: string | null
  logPath?: string | null
  lastExitCode?: number | null
}

function defaultDeps(): ServeServiceDeps {
  return {
    platform: process.platform,
    env: process.env,
    homeDir: homedir(),
    uid: process.getuid?.() ?? 0,
    run: runServeServiceManager
  }
}

/** Render and optionally install the supervised serve service for the current platform. */
export async function installServeService(
  options: {
    command: string | null
    system?: boolean
    port?: string | null
    bind?: string | null
    pairingAddress?: string | null
    allowPublic?: boolean
    refusePublic?: boolean
    dryRun: boolean
  },
  deps: ServeServiceDeps = defaultDeps()
): Promise<Record<string, unknown>> {
  return deps.platform === 'win32'
    ? installWindowsServeService(options, deps)
    : installUnixServeService(options, deps)
}

export async function readServeServiceStatus(
  deps: ServeServiceDeps = defaultDeps(),
  options: { system?: boolean } = {}
): Promise<ServeServiceStatus> {
  return deps.platform === 'win32'
    ? readWindowsServeServiceStatus(deps, options)
    : readUnixServeServiceStatus(deps, options)
}

export async function restartServeService(
  deps: ServeServiceDeps = defaultDeps(),
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  return deps.platform === 'win32'
    ? restartWindowsServeService(deps, options)
    : restartUnixServeService(deps, options)
}

export async function readServeServiceLogs(
  options: { system?: boolean; lines?: number } = {},
  deps: ServeServiceDeps = defaultDeps()
): Promise<ServeServiceLogsResult> {
  return deps.platform === 'win32'
    ? readWindowsServeServiceLogs(options, deps)
    : readUnixServeServiceLogs(options, deps)
}

export async function uninstallServeService(
  deps: ServeServiceDeps = defaultDeps(),
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  return deps.platform === 'win32'
    ? uninstallWindowsServeService(deps, options)
    : uninstallUnixServeService(deps, options)
}

function emit<T>(result: T, json: boolean, format: (value: T) => string): void {
  console.log(json ? JSON.stringify({ ok: true, result }, null, 2) : format(result))
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function optionalPositiveInt(value: unknown): number | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const parsed = Number.parseInt(value, 10)
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new RuntimeClientError('invalid_argument', `--lines must be a positive integer: ${value}`)
  }
  return parsed
}

export const SERVE_SERVICE_HANDLERS: Record<string, CommandHandler> = {
  'serve service install': async ({ flags, json }) => {
    if (flags.get('allow-public') === true && flags.get('refuse-public') === true) {
      throw new RuntimeClientError(
        'invalid_argument',
        'Use either --allow-public or --refuse-public, not both.'
      )
    }
    const options = {
      command: optionalString(flags.get('command')),
      system: flags.get('system') === true,
      port: getOptionalServePort(flags),
      bind: getOptionalServeBind(flags),
      pairingAddress: optionalString(flags.get('pairing-address')),
      allowPublic: flags.get('allow-public') === true,
      refusePublic: flags.get('refuse-public') === true,
      dryRun: flags.has('dry-run')
    }
    reenterPackagedElectron()
    emit(await installServeService(options), json, formatServeServiceInstall)
  },
  'serve service status': async ({ flags, json }) => {
    emit(
      await readServeServiceStatus(defaultDeps(), { system: flags.get('system') === true }),
      json,
      formatServeServiceStatus
    )
  },
  'serve service restart': async ({ flags, json }) => {
    emit(
      await restartServeService(defaultDeps(), { system: flags.get('system') === true }),
      json,
      formatServeServiceRestart
    )
  },
  'serve service logs': async ({ flags, json }) => {
    emit(
      await readServeServiceLogs({
        system: flags.get('system') === true,
        lines: optionalPositiveInt(flags.get('lines'))
      }),
      json,
      formatServeServiceLogs
    )
  },
  'serve service uninstall': async ({ flags, json }) => {
    emit(
      await uninstallServeService(defaultDeps(), { system: flags.get('system') === true }),
      json,
      (value) =>
        value.removed
          ? `Removed ${String(value.name)}.`
          : `${String(value.name)} was not installed.`
    )
  }
}
