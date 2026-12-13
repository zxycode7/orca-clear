import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { RuntimeClientError } from '../runtime/connection/types'
import {
  clearServeSupervisorBrake,
  readServeSupervisorBrake
} from '../runtime/serve/supervision/serve-supervisor-brake'
import type { ServeServiceRun } from '../../shared/remote-runtime/serve-supervisor/serve-service-unit-removal'
import {
  dirnamePlatformPath,
  resolveWindowsServiceCommand,
  resolveWindowsUserDataPaths
} from './serve-service-windows-quoting'
import {
  buildWindowsServiceScCommands,
  renderWindowsServeService,
  type WindowsServeServiceManager,
  type WindowsServeServiceMode,
  type WindowsServeServiceSpec
} from './serve-service-windows-spec'
import {
  isWindowsAccessDenied,
  parseScQueryExOutput,
  parseSchtasksStatusOutput
} from './serve-service-windows-status-parse'

export * from './serve-service-windows-quoting'
export * from './serve-service-windows-spec'
export * from './serve-service-windows-status-parse'

export type WindowsServeServiceDeps = {
  env: NodeJS.ProcessEnv
  homeDir: string
  run: ServeServiceRun
  fileExists?: (candidate: string) => boolean
}

export type WindowsServeServiceStatus = {
  installed: boolean
  manager: WindowsServeServiceManager
  mode: WindowsServeServiceMode
  name: string
  unitPath: string
  logPath: string
  taskPath: string | null
  verdict: 'live' | 'exited' | 'unverifiable'
  pid: number | null
  detail: string
  gaveUp: string | null
  lastExitCode: number | null
}

export type ServeServiceLogsResult = {
  manager: 'launchd' | 'systemd' | WindowsServeServiceManager
  name: string
  logPath: string | null
  exists: boolean
  lines: string[]
}

const DEFAULT_LOG_LINES = 100
const MAX_LOG_LINES = 2_000
const PLACEHOLDER_WINDOWS_COMMAND = 'C:\\Program Files\\Orca\\resources\\bin\\orca.exe'

async function mustRunWindows(
  deps: WindowsServeServiceDeps,
  program: 'schtasks.exe' | 'sc.exe',
  args: string[],
  systemMode: boolean
): Promise<void> {
  const result = await deps.run(program, args)
  if (result.code === 0) {
    return
  }
  if (systemMode && isWindowsAccessDenied(result.code, result.out)) {
    throw new RuntimeClientError(
      'permission_denied',
      'Installing or managing a `--system` Windows Service requires Administrator privileges. Re-run from an elevated terminal, or omit `--system` to use a non-elevated user Task Scheduler service.'
    )
  }
  throw new RuntimeClientError(
    'service_manager_failed',
    `\`${[program, ...args].join(' ')}\` failed: ${result.out.trim() || `exit ${String(result.code)}`}`
  )
}

async function fileExistsAsync(targetPath: string): Promise<boolean> {
  return access(targetPath).then(
    () => true,
    () => false
  )
}

function windowsSpecForAction(
  deps: WindowsServeServiceDeps,
  options: { system?: boolean } = {}
): { spec: WindowsServeServiceSpec; userDataPath: string } {
  const paths = resolveWindowsUserDataPaths(deps.env, deps.homeDir)
  const spec = renderWindowsServeService({
    homeDir: deps.homeDir,
    command: PLACEHOLDER_WINDOWS_COMMAND,
    userDataPath: paths.userDataPath,
    defaultUserDataPath: paths.defaultUserDataPath,
    system: options.system === true
  })
  return { spec, userDataPath: paths.userDataPath }
}

export async function installWindowsServeService(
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
  deps: WindowsServeServiceDeps
): Promise<Record<string, unknown>> {
  const paths = resolveWindowsUserDataPaths(deps.env, deps.homeDir)
  const command = resolveWindowsServiceCommand(options.command, deps.env, deps.fileExists)
  const spec = renderWindowsServeService({
    homeDir: deps.homeDir,
    command,
    userDataPath: paths.userDataPath,
    defaultUserDataPath: paths.defaultUserDataPath,
    system: options.system === true,
    port: options.port,
    bind: options.bind,
    pairingAddress: options.pairingAddress,
    allowPublic: options.allowPublic,
    refusePublic: options.refusePublic
  })
  if (options.dryRun) {
    return { installed: false, dryRun: true, windowless: true, ...spec }
  }
  await mkdir(dirnamePlatformPath(spec.unitPath), { recursive: true })
  await writeFile(spec.unitPath, spec.content, 'utf8')
  await mkdir(dirnamePlatformPath(spec.logPath), { recursive: true })
  clearServeSupervisorBrake(paths.userDataPath)

  if (spec.mode === 'user') {
    const taskPath = spec.taskPath as string
    await mustRunWindows(
      deps,
      'schtasks.exe',
      ['/Create', '/TN', taskPath, '/XML', spec.unitPath, '/F'],
      false
    )
    await mustRunWindows(deps, 'schtasks.exe', ['/Run', '/TN', taskPath], false)
    return {
      installed: true,
      manager: spec.manager,
      mode: spec.mode,
      name: spec.name,
      taskPath,
      unitPath: spec.unitPath,
      logPath: spec.logPath,
      windowless: true
    }
  }

  const sc = buildWindowsServiceScCommands(spec)
  const existing = await deps.run('sc.exe', sc.query)
  const parsed = parseScQueryExOutput(existing.out, existing.code)
  if (parsed.registered) {
    await deps.run('sc.exe', sc.stop)
    await mustRunWindows(deps, 'sc.exe', sc.config, true)
  } else {
    await mustRunWindows(deps, 'sc.exe', sc.create, true)
  }
  await mustRunWindows(deps, 'sc.exe', sc.failure, true)
  await mustRunWindows(deps, 'sc.exe', sc.description, true)
  await mustRunWindows(deps, 'sc.exe', sc.start, true)
  return {
    installed: true,
    manager: spec.manager,
    mode: spec.mode,
    name: spec.name,
    unitPath: spec.unitPath,
    logPath: spec.logPath,
    windowless: true
  }
}

export async function readWindowsServeServiceStatus(
  deps: WindowsServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<WindowsServeServiceStatus> {
  const { spec, userDataPath } = windowsSpecForAction(deps, options)
  const unitExists = await fileExistsAsync(spec.unitPath)
  const gaveUp = readServeSupervisorBrake(userDataPath)?.gaveUp?.reason ?? null
  const result =
    spec.mode === 'user'
      ? await deps.run('schtasks.exe', [
          '/Query',
          '/TN',
          spec.taskPath as string,
          '/FO',
          'LIST',
          '/V'
        ])
      : await deps.run('sc.exe', buildWindowsServiceScCommands(spec).query)
  const parsed =
    spec.mode === 'user'
      ? parseSchtasksStatusOutput(result.out, result.code)
      : parseScQueryExOutput(result.out, result.code)
  return {
    installed: unitExists || parsed.registered,
    manager: spec.manager,
    mode: spec.mode,
    name: spec.name,
    unitPath: spec.unitPath,
    logPath: spec.logPath,
    taskPath: spec.taskPath,
    verdict: parsed.verdict,
    pid: parsed.pid,
    detail: parsed.detail,
    gaveUp,
    lastExitCode: parsed.lastExitCode
  }
}

export async function restartWindowsServeService(
  deps: WindowsServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  const { spec, userDataPath } = windowsSpecForAction(deps, options)
  clearServeSupervisorBrake(userDataPath)
  if (spec.mode === 'user') {
    const taskPath = spec.taskPath as string
    await deps.run('schtasks.exe', ['/End', '/TN', taskPath])
    await mustRunWindows(deps, 'schtasks.exe', ['/Run', '/TN', taskPath], false)
  } else {
    const sc = buildWindowsServiceScCommands(spec)
    await deps.run('sc.exe', sc.stop)
    await mustRunWindows(deps, 'sc.exe', sc.start, true)
  }
  const status = await readWindowsServeServiceStatus(deps, options)
  return {
    restarted: true,
    manager: spec.manager,
    mode: spec.mode,
    name: spec.name,
    unitPath: spec.unitPath,
    status
  }
}

export async function uninstallWindowsServeService(
  deps: WindowsServeServiceDeps,
  options: { system?: boolean } = {}
): Promise<Record<string, unknown>> {
  const { spec } = windowsSpecForAction(deps, options)
  const unitExisted = await fileExistsAsync(spec.unitPath)
  let managerExisted = false
  if (spec.mode === 'user') {
    const taskPath = spec.taskPath as string
    await deps.run('schtasks.exe', ['/End', '/TN', taskPath])
    const del = await deps.run('schtasks.exe', ['/Delete', '/TN', taskPath, '/F'])
    managerExisted = del.code === 0
  } else {
    const sc = buildWindowsServiceScCommands(spec)
    await deps.run('sc.exe', sc.stop)
    const del = await deps.run('sc.exe', sc.delete)
    if (del.code !== 0 && isWindowsAccessDenied(del.code, del.out)) {
      throw new RuntimeClientError(
        'permission_denied',
        'Removing a `--system` Windows Service requires Administrator privileges.'
      )
    }
    managerExisted = del.code === 0
  }
  await rm(spec.unitPath, { force: true })
  return {
    removed: unitExisted || managerExisted,
    manager: spec.manager,
    mode: spec.mode,
    name: spec.name,
    unitPath: spec.unitPath
  }
}

export async function readWindowsServeServiceLogs(
  options: { system?: boolean; lines?: number } = {},
  deps: WindowsServeServiceDeps
): Promise<ServeServiceLogsResult> {
  const { spec } = windowsSpecForAction(deps, options)
  const limit = Math.max(1, Math.min(MAX_LOG_LINES, Math.trunc(options.lines ?? DEFAULT_LOG_LINES)))
  try {
    const raw = await readFile(spec.logPath, 'utf8')
    const allLines = raw.replace(/\r\n/g, '\n').split('\n')
    if (allLines.at(-1) === '') {
      allLines.pop()
    }
    return {
      manager: spec.manager,
      name: spec.name,
      logPath: spec.logPath,
      exists: true,
      lines: allLines.slice(-limit)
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
