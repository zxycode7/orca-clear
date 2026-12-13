import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { RuntimeClientError } from '../runtime/connection/types'
import { resolveServeBindValue } from '../runtime/commands/serve-bind-flag'
import { resolveLaunchUserDataPath } from '../runtime/profile/launch-user-data-path'
import { getPlatformUserDataPath } from '../runtime/profile/metadata'
import {
  clearServeSupervisorBrake,
  readServeSupervisorBrake
} from '../runtime/serve/supervision/serve-supervisor-brake'
import {
  renderServeService,
  resolveServeServiceManager,
  type ServeServiceSpec
} from '../runtime/serve/supervision/serve-service-unit'
import { resolveServiceCommand, resolveServicePath } from '../runtime/app-launch/serve-app-launcher'
import { removeServeServiceUnit } from '../../shared/remote-runtime/serve-supervisor/serve-service-unit-removal'
import type { ServeServiceDeps, ServeServiceStatus } from './serve-service'
import type { ServeServiceLogsResult } from './serve-service-windows'

function requireUnixManager(platform: NodeJS.Platform, system?: boolean): void {
  if (system) {
    throw new RuntimeClientError('invalid_argument', '`--system` is only supported on Windows.')
  }
  if (!resolveServeServiceManager(platform)) {
    throw new RuntimeClientError(
      'unsupported_platform',
      `\`orca serve service\` is not supported on ${platform}.`
    )
  }
}

function unixServiceSpec(
  deps: ServeServiceDeps,
  options: {
    command: string
    port?: string | null
    bind?: string | null
    pairingAddress?: string | null
    allowPublic?: boolean
    refusePublic?: boolean
  }
): ServeServiceSpec {
  return renderServeService({
    platform: deps.platform,
    homeDir: deps.homeDir,
    command: options.command,
    userDataPath: resolveLaunchUserDataPath(deps.env),
    defaultUserDataPath: getPlatformUserDataPath(deps.platform, deps.homeDir),
    path: resolveServicePath(deps.env),
    port: options.port,
    bind:
      options.bind === null || options.bind === undefined
        ? null
        : resolveServeBindValue(options.bind),
    pairingAddress: options.pairingAddress,
    allowPublic: options.allowPublic,
    refusePublic: options.refusePublic
  })
}

async function lingerState(deps: ServeServiceDeps): Promise<'yes' | 'no' | 'unknown'> {
  const result = await deps.run('loginctl', [
    'show-user',
    String(deps.uid),
    '--property=Linger',
    '--value'
  ])
  const value = result.out.trim()
  return result.code === 0 && (value === 'yes' || value === 'no') ? value : 'unknown'
}

async function mustRun(deps: ServeServiceDeps, program: string, args: string[]): Promise<void> {
  const result = await deps.run(program, args)
  if (result.code !== 0) {
    throw new RuntimeClientError(
      'service_manager_failed',
      `\`${[program, ...args].join(' ')}\` failed: ${result.out.trim() || `exit ${String(result.code)}`}`
    )
  }
}

export async function installUnixServeService(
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
  deps: ServeServiceDeps
): Promise<Record<string, unknown>> {
  requireUnixManager(deps.platform, options.system)
  const spec = unixServiceSpec(deps, {
    ...options,
    command: resolveServiceCommand(options.command, deps)
  })
  if (options.dryRun) {
    return { installed: false, dryRun: true, ...spec }
  }
  mkdirSync(dirname(spec.unitPath), { recursive: true })
  writeFileSync(spec.unitPath, spec.content, { mode: 0o644 })
  if (spec.logPath) {
    mkdirSync(dirname(spec.logPath), { recursive: true, mode: 0o700 })
  }
  clearServeSupervisorBrake(resolveLaunchUserDataPath(deps.env))
  if (spec.manager === 'launchd') {
    await deps.run('launchctl', ['bootout', `gui/${deps.uid}/${spec.name}`])
    await mustRun(deps, 'launchctl', ['bootstrap', `gui/${deps.uid}`, spec.unitPath])
    return {
      installed: true,
      manager: spec.manager,
      name: spec.name,
      unitPath: spec.unitPath,
      logPath: spec.logPath
    }
  }
  await mustRun(deps, 'systemctl', ['--user', 'daemon-reload'])
  await mustRun(deps, 'systemctl', ['--user', 'enable', spec.name])
  await mustRun(deps, 'systemctl', ['--user', 'restart', spec.name])
  return {
    installed: true,
    manager: spec.manager,
    name: spec.name,
    unitPath: spec.unitPath,
    linger: await lingerState(deps)
  }
}

export async function readUnixServeServiceStatus(
  deps: ServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<ServeServiceStatus> {
  requireUnixManager(deps.platform, options.system)
  const spec = unixServiceSpec(deps, { command: 'orca' })
  const base = {
    installed: existsSync(spec.unitPath),
    manager: spec.manager,
    name: spec.name,
    unitPath: spec.unitPath,
    logPath: spec.logPath,
    gaveUp: readServeSupervisorBrake(resolveLaunchUserDataPath(deps.env))?.gaveUp?.reason ?? null
  }
  if (spec.manager === 'launchd') {
    const result = await deps.run('launchctl', ['print', `gui/${deps.uid}/${spec.name}`])
    if (result.code === null) {
      return { ...base, verdict: 'unverifiable', pid: null, detail: 'launchctl did not answer' }
    }
    if (result.code === 113) {
      return { ...base, verdict: 'exited', pid: null, detail: 'not loaded' }
    }
    if (result.code !== 0) {
      return {
        ...base,
        verdict: 'unverifiable',
        pid: null,
        detail: result.out.trim() || 'launchctl failed'
      }
    }
    const pid = Number(/^\s*pid = (\d+)/m.exec(result.out)?.[1] ?? 0) || null
    const state = /^\s*state = (\S+)/m.exec(result.out)?.[1] ?? 'unknown'
    return { ...base, verdict: pid ? 'live' : 'exited', pid, detail: state }
  }
  const result = await deps.run('systemctl', [
    '--user',
    'show',
    spec.name,
    '--property=ActiveState,SubState,MainPID'
  ])
  if (result.code !== 0) {
    return {
      ...base,
      verdict: 'unverifiable',
      pid: null,
      detail: 'systemctl --user did not answer'
    }
  }
  const field = (key: string): string =>
    new RegExp(`^${key}=(.*)$`, 'm').exec(result.out)?.[1] ?? ''
  const pid = Number(field('MainPID')) || null
  const active = field('ActiveState')
  return {
    ...base,
    verdict: active === 'active' && pid ? 'live' : 'exited',
    pid,
    detail: `${active || 'unknown'} (${field('SubState') || 'unknown'})`
  }
}

export async function restartUnixServeService(
  deps: ServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  requireUnixManager(deps.platform, options.system)
  const spec = unixServiceSpec(deps, { command: 'orca' })
  clearServeSupervisorBrake(resolveLaunchUserDataPath(deps.env))
  if (spec.manager === 'launchd') {
    const kicked = await deps.run('launchctl', ['kickstart', '-k', `gui/${deps.uid}/${spec.name}`])
    if (kicked.code !== 0) {
      await mustRun(deps, 'launchctl', ['bootstrap', `gui/${deps.uid}`, spec.unitPath])
    }
  } else {
    await mustRun(deps, 'systemctl', ['--user', 'restart', spec.name])
  }
  const status = await readUnixServeServiceStatus(deps, options)
  return {
    restarted: true,
    manager: spec.manager,
    name: spec.name,
    unitPath: spec.unitPath,
    status
  }
}

export async function readUnixServeServiceLogs(
  options: { system?: boolean; lines?: number },
  deps: ServeServiceDeps
): Promise<ServeServiceLogsResult> {
  requireUnixManager(deps.platform, options.system)
  const spec = unixServiceSpec(deps, { command: 'orca' })
  const limit = Math.max(1, Math.min(2_000, Math.trunc(options.lines ?? 100)))
  if (spec.manager === 'launchd' && spec.logPath) {
    try {
      const lines = (await readFile(spec.logPath, 'utf8')).replace(/\r\n/g, '\n').split('\n')
      if (lines.at(-1) === '') {
        lines.pop()
      }
      return {
        manager: spec.manager,
        name: spec.name,
        logPath: spec.logPath,
        exists: true,
        lines: lines.slice(-limit)
      }
    } catch {
      return {
        manager: spec.manager,
        name: spec.name,
        logPath: spec.logPath,
        exists: false,
        lines: []
      }
    }
  }
  const result = await deps.run('journalctl', [
    '--user',
    '-u',
    spec.name,
    '-n',
    String(limit),
    '--no-pager'
  ])
  const lines =
    result.code === 0 ? result.out.replace(/\r\n/g, '\n').split('\n').filter(Boolean) : []
  return { manager: spec.manager, name: spec.name, logPath: null, exists: result.code === 0, lines }
}

export async function uninstallUnixServeService(
  deps: ServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  requireUnixManager(deps.platform, options.system)
  const spec = unixServiceSpec(deps, { command: 'orca' })
  const existed = await removeServeServiceUnit(spec, deps.run, deps.uid)
  return { removed: existed, manager: spec.manager, name: spec.name, unitPath: spec.unitPath }
}
