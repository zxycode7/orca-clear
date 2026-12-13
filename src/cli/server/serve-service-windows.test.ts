import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  installServeService,
  readServeServiceLogs,
  readServeServiceStatus,
  restartServeService,
  uninstallServeService,
  type ServeServiceDeps
} from './serve-service'
import {
  formatServeServiceInstall,
  formatServeServiceLogs,
  formatServeServiceRestart,
  formatServeServiceStatus
} from './serve-service-format'
import {
  assertSafeWindowsLauncherPath,
  buildWindowsServiceBinPath,
  buildWindowsServiceScCommands,
  escapeWindowsXml,
  parseScQueryExOutput,
  parseSchtasksStatusOutput,
  quoteWindowsArg,
  renderWindowsServeService,
  resolveWindowsServiceCommand
} from './serve-service-windows'

const tempDirs: string[] = []

function makeTempDir(prefix = 'orca-win-service-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Windows service quoting, escaping, and injection guards', () => {
  it('quotes Microsoft CRT CommandLineToArgvW arguments accurately', () => {
    expect(quoteWindowsArg('serve')).toBe('serve')
    expect(quoteWindowsArg('')).toBe('""')
    expect(quoteWindowsArg('C:\\Program Files\\Orca Clear\\orca.exe')).toBe(
      '"C:\\Program Files\\Orca Clear\\orca.exe"'
    )
    expect(quoteWindowsArg('trailing\\backslash\\')).toBe('trailing\\backslash\\')
    expect(quoteWindowsArg('with space and trailing\\')).toBe('"with space and trailing\\\\"')
    expect(quoteWindowsArg('say "hello"')).toBe('"say \\"hello\\""')
    expect(quoteWindowsArg('a\\"b')).toBe('"a\\\\\\"b"')
  })

  it('builds safe sc.exe binPath strings and rejects relative paths, control chars, and shell wrappers', () => {
    const binPath = buildWindowsServiceBinPath(
      'C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe',
      ['serve', '--supervise', '--no-pairing', '--port', '6768']
    )
    expect(binPath).toBe(
      '"C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe" serve --supervise --no-pairing --port 6768'
    )

    expect(() => assertSafeWindowsLauncherPath('orca.exe')).toThrow(/absolute path/i)
    expect(() => assertSafeWindowsLauncherPath('.\\orca.exe')).toThrow(/absolute path/i)
    expect(() => assertSafeWindowsLauncherPath('C:\\Windows\\System32\\cmd.exe')).toThrow(
      /refuses console\/script wrapper/i
    )
    expect(() => assertSafeWindowsLauncherPath('C:\\Windows\\System32\\powershell.exe')).toThrow(
      /refuses console\/script wrapper/i
    )
    expect(() => assertSafeWindowsLauncherPath('C:\\Orca\\orca.cmd')).toThrow(
      /refuses console\/script wrapper/i
    )
    expect(() => assertSafeWindowsLauncherPath('C:\\Orca\\orca.bat')).toThrow(
      /refuses console\/script wrapper/i
    )
    expect(() => assertSafeWindowsLauncherPath('C:\\Orca\\start.ps1')).toThrow(
      /refuses console\/script wrapper/i
    )
    expect(() => assertSafeWindowsLauncherPath('C:\\Orca\\orca.exe\r\nwhoami')).toThrow(
      /control characters/i
    )
    expect(() => quoteWindowsArg('bad\narg')).toThrow(/control characters/i)
    expect(() => quoteWindowsArg('bad\0arg')).toThrow(/control characters/i)
  })

  it('escapes XML metacharacters and rejects illegal XML control characters', () => {
    expect(escapeWindowsXml(`a & b <tag> "q" 's'`)).toBe(
      'a &amp; b &lt;tag&gt; &quot;q&quot; &apos;s&apos;'
    )
    expect(() => escapeWindowsXml('bad\x00xml')).toThrow(/control characters/i)
    expect(() => escapeWindowsXml('bad\x1fxml')).toThrow(/control characters/i)
  })

  it('discovers native orca.exe from ORCA_APP_EXECUTABLE, LOCALAPPDATA, or PATH', () => {
    const existing = new Set([
      'C:\\Users\\Alice\\AppData\\Local\\Programs\\Orca Clear\\resources\\bin\\orca.exe'
    ])
    const found = resolveWindowsServiceCommand(
      null,
      { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local', PATH: '' },
      (candidate) => existing.has(candidate)
    )
    expect(found).toBe(
      'C:\\Users\\Alice\\AppData\\Local\\Programs\\Orca Clear\\resources\\bin\\orca.exe'
    )

    expect(() => resolveWindowsServiceCommand(null, { PATH: '' }, () => false)).toThrow(
      /Could not locate the native Windows Orca CLI launcher/i
    )
  })
})

describe('Windows Task Scheduler XML and sc.exe spec generation', () => {
  it('renders non-elevated windowless Task Scheduler XML with OnLogon and RestartOnFailure', () => {
    const spec = renderWindowsServeService({
      homeDir: 'C:\\Users\\Alice',
      command: 'C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe',
      userDataPath: 'C:\\Users\\Alice\\AppData\\Roaming\\orca',
      defaultUserDataPath: 'C:\\Users\\Alice\\AppData\\Roaming\\orca',
      port: '6768',
      bind: '127.0.0.1',
      pairingAddress: 'workstation.local&tag=<x>'
    })

    expect(spec.manager).toBe('windows-task-scheduler')
    expect(spec.mode).toBe('user')
    expect(spec.name).toBe('OrcaServe')
    expect(spec.taskPath).toBe('\\Orca\\OrcaServe')
    expect(spec.content).toContain('<LogonTrigger>')
    expect(spec.content).toContain('<LogonType>InteractiveToken</LogonType>')
    expect(spec.content).toContain('<RunLevel>LeastPrivilege</RunLevel>')
    expect(spec.content).toContain('<Hidden>true</Hidden>')
    expect(spec.content).toContain('<ExecutionTimeLimit>PT0S</ExecutionTimeLimit>')
    expect(spec.content).toContain('<RestartOnFailure>')
    expect(spec.content).toContain('<Interval>PT1M</Interval>')
    expect(spec.content).toContain('<Count>3</Count>')
    expect(spec.content).toContain(
      '<Command>C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe</Command>'
    )
    expect(spec.content).toContain(
      'serve --supervise --no-pairing --port 6768 --bind 127.0.0.1 --pairing-address workstation.local&amp;tag=&lt;x&gt;'
    )
    expect(spec.content).not.toContain('<x>')
  })

  it('adds profile hash suffix and --user-data-dir for non-default profiles', () => {
    const spec = renderWindowsServeService({
      homeDir: 'C:\\Users\\Alice',
      command: 'C:\\Orca\\orca.exe',
      userDataPath: 'C:\\Users\\Alice\\AppData\\Roaming\\orca-staging',
      defaultUserDataPath: 'C:\\Users\\Alice\\AppData\\Roaming\\orca',
      system: true
    })

    expect(spec.manager).toBe('windows-service')
    expect(spec.name).toMatch(/^OrcaServe-[0-9a-f]{8}$/)
    expect(spec.args).toContain('--user-data-dir=C:\\Users\\Alice\\AppData\\Roaming\\orca-staging')
    const sc = buildWindowsServiceScCommands(spec)
    expect(sc.create[0]).toBe('create')
    expect(sc.create[1]).toBe(spec.name)
    expect(sc.create).toContain('binPath=')
    expect(sc.create).toContain('start=')
    expect(sc.create).toContain('auto')
    expect(sc.failure).toEqual([
      'failure',
      spec.name,
      'reset=',
      '900',
      'actions=',
      'restart/10000/restart/30000/restart/60000'
    ])
  })
})

describe('Windows schtasks / sc.exe status parsers', () => {
  it('parses schtasks /Query /FO LIST /V running, ready, missing, and timeout outputs', () => {
    expect(
      parseSchtasksStatusOutput(
        'TaskName: \\Orca\\OrcaServe\r\nStatus: Running\r\nLast Result: 0\r\n',
        0
      )
    ).toEqual({
      registered: true,
      verdict: 'live',
      pid: null,
      detail: 'running',
      lastExitCode: 0
    })

    expect(
      parseSchtasksStatusOutput(
        'TaskName: \\Orca\\OrcaServe\r\nStatus: Ready\r\nLast Result: 0x41301\r\n',
        0
      )
    ).toEqual({
      registered: true,
      verdict: 'exited',
      pid: null,
      detail: 'ready',
      lastExitCode: 0x41301
    })

    expect(
      parseSchtasksStatusOutput('ERROR: The system cannot find the file specified.', 1)
    ).toMatchObject({
      registered: false,
      verdict: 'exited',
      detail: 'not registered'
    })

    expect(parseSchtasksStatusOutput('', null)).toMatchObject({
      registered: false,
      verdict: 'unverifiable'
    })
  })

  it('parses sc.exe queryex running, stopped, missing (1060), and timeout outputs', () => {
    const running = [
      'SERVICE_NAME: OrcaServe',
      '        STATE              : 4  RUNNING',
      '        WIN32_EXIT_CODE    : 0  (0x0)',
      '        PID                : 4820'
    ].join('\r\n')
    expect(parseScQueryExOutput(running, 0)).toEqual({
      registered: true,
      verdict: 'live',
      pid: 4820,
      detail: 'running',
      lastExitCode: 0
    })

    const stopped = [
      'SERVICE_NAME: OrcaServe',
      '        STATE              : 1  STOPPED',
      '        WIN32_EXIT_CODE    : 1077  (0x435)',
      '        PID                : 0'
    ].join('\r\n')
    expect(parseScQueryExOutput(stopped, 0)).toEqual({
      registered: true,
      verdict: 'exited',
      pid: null,
      detail: 'stopped',
      lastExitCode: 1077
    })

    expect(
      parseScQueryExOutput('[SC] EnumQueryServicesStatus:OpenService FAILED 1060:', 1060)
    ).toMatchObject({
      registered: false,
      verdict: 'exited',
      detail: 'not installed'
    })

    expect(parseScQueryExOutput('', null)).toMatchObject({
      registered: false,
      verdict: 'unverifiable'
    })
  })
})

describe('Windows serve service lifecycle flows & cross-platform parity', () => {
  it('runs non-elevated user Task Scheduler install -> status -> restart -> logs -> uninstall', async () => {
    const homeDir = makeTempDir()
    const calls: { program: string; args: string[] }[] = []
    let taskStatus = 'Ready'

    const run = vi.fn(async (program: string, args: string[]) => {
      calls.push({ program, args })
      if (program === 'schtasks.exe' && args[0] === '/Create') {
        return {
          code: 0,
          out: 'SUCCESS: The scheduled task "\\Orca\\OrcaServe" has successfully been created.'
        }
      }
      if (program === 'schtasks.exe' && args[0] === '/Run') {
        taskStatus = 'Running'
        return { code: 0, out: 'SUCCESS: Attempted to run the scheduled task "\\Orca\\OrcaServe".' }
      }
      if (program === 'schtasks.exe' && args[0] === '/End') {
        taskStatus = 'Ready'
        return { code: 0, out: 'SUCCESS' }
      }
      if (program === 'schtasks.exe' && args[0] === '/Query') {
        return {
          code: 0,
          out: `TaskName: \\Orca\\OrcaServe\r\nStatus: ${taskStatus}\r\nLast Result: 0\r\n`
        }
      }
      if (program === 'schtasks.exe' && args[0] === '/Delete') {
        return { code: 0, out: 'SUCCESS' }
      }
      return { code: 1, out: 'unexpected' }
    })

    const deps: ServeServiceDeps = {
      platform: 'win32',
      env: { APPDATA: join(homeDir, 'AppData', 'Roaming') },
      homeDir,
      uid: 0,
      run
    }
    const launcher = 'C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe'

    // Dry-run makes zero filesystem or schtasks calls.
    const dry = await installServeService({ command: launcher, dryRun: true, port: '6768' }, deps)
    expect(dry.dryRun).toBe(true)
    expect(dry.installed).toBe(false)
    expect(calls).toHaveLength(0)

    const installed = await installServeService(
      { command: launcher, dryRun: false, port: '6768' },
      deps
    )
    expect(installed).toMatchObject({
      installed: true,
      manager: 'windows-task-scheduler',
      mode: 'user',
      name: 'OrcaServe',
      taskPath: '\\Orca\\OrcaServe',
      windowless: true
    })
    expect(existsSync(String(installed.unitPath))).toBe(true)
    expect(readFileSync(String(installed.unitPath), 'utf8')).toContain('<Hidden>true</Hidden>')
    expect(formatServeServiceInstall(installed)).toContain('non-elevated, windowless')

    const status = await readServeServiceStatus(deps)
    expect(status).toMatchObject({
      installed: true,
      manager: 'windows-task-scheduler',
      mode: 'user',
      name: 'OrcaServe',
      verdict: 'live',
      detail: 'running',
      lastExitCode: 0
    })
    expect(formatServeServiceStatus(status)).toContain('OrcaServe (windows-task-scheduler): live')

    const restarted = await restartServeService(deps)
    expect(restarted.restarted).toBe(true)
    expect(formatServeServiceRestart(restarted)).toContain('Restarted OrcaServe')

    const logPath = String(installed.logPath)
    mkdirSync(join(homeDir, 'AppData', 'Roaming', 'orca', 'logs'), { recursive: true })
    writeFileSync(logPath, 'line 1\r\nline 2\r\nline 3\r\n', 'utf8')
    const logs = await readServeServiceLogs({ lines: 2 }, deps)
    expect(logs).toEqual({
      manager: 'windows-task-scheduler',
      name: 'OrcaServe',
      logPath,
      exists: true,
      lines: ['line 2', 'line 3']
    })
    expect(formatServeServiceLogs(logs)).toBe('line 2\nline 3')

    const removed = await uninstallServeService(deps)
    expect(removed).toMatchObject({
      removed: true,
      manager: 'windows-task-scheduler',
      name: 'OrcaServe'
    })
    expect(existsSync(String(installed.unitPath))).toBe(false)
  })

  it('installs, upgrades, reports permission denial, and uninstalls --system Windows Service via sc.exe', async () => {
    const homeDir = makeTempDir()
    const commands: string[][] = []
    let created = false

    const run = vi.fn(async (program: string, args: string[]) => {
      expect(program).toBe('sc.exe')
      commands.push(args)
      if (args[0] === 'queryex') {
        return created
          ? {
              code: 0,
              out: 'STATE : 4 RUNNING\r\nWIN32_EXIT_CODE : 0\r\nPID : 9001\r\n'
            }
          : { code: 1060, out: 'OpenService FAILED 1060: The specified service does not exist.' }
      }
      if (args[0] === 'create') {
        created = true
      }
      if (args[0] === 'delete') {
        created = false
      }
      return { code: 0, out: '[SC] Success' }
    })

    const deps: ServeServiceDeps = {
      platform: 'win32',
      env: { APPDATA: join(homeDir, 'AppData', 'Roaming') },
      homeDir,
      uid: 0,
      run
    }
    const launcher = 'C:\\Program Files\\Orca Clear\\resources\\bin\\orca.exe'

    const installed = await installServeService(
      { command: launcher, system: true, dryRun: false },
      deps
    )
    expect(installed).toMatchObject({
      installed: true,
      manager: 'windows-service',
      mode: 'system',
      name: 'OrcaServe'
    })
    expect(commands.map((c) => c[0])).toEqual([
      'queryex',
      'create',
      'failure',
      'description',
      'start'
    ])

    // Second install updates existing service with `sc.exe stop` + `sc.exe config`.
    commands.length = 0
    await installServeService({ command: launcher, system: true, dryRun: false }, deps)
    expect(commands.map((c) => c[0])).toEqual([
      'queryex',
      'stop',
      'config',
      'failure',
      'description',
      'start'
    ])

    const status = await readServeServiceStatus(deps, { system: true })
    expect(status).toMatchObject({
      installed: true,
      manager: 'windows-service',
      mode: 'system',
      verdict: 'live',
      pid: 9001
    })

    const removed = await uninstallServeService(deps, { system: true })
    expect(removed.removed).toBe(true)

    // Non-elevated --system returns clear permission_denied remediation.
    const deniedDeps: ServeServiceDeps = {
      ...deps,
      run: async (_program, args) =>
        args[0] === 'queryex'
          ? { code: 1060, out: '1060' }
          : { code: 5, out: '[SC] CreateService FAILED 5: Access is denied.' }
    }
    await expect(
      installServeService({ command: launcher, system: true, dryRun: false }, deniedDeps)
    ).rejects.toThrow(/Administrator privileges.*omit `--system`/i)
  })

  it('preserves cross-platform status JSON schema parity and rejects --system on Unix', async () => {
    const homeDir = makeTempDir()
    const linuxDeps: ServeServiceDeps = {
      platform: 'linux',
      env: {
        XDG_CONFIG_HOME: join(homeDir, '.config'),
        ORCA_USER_DATA_PATH: join(homeDir, '.config', 'orca')
      },
      homeDir,
      uid: 1000,
      run: async () => ({ code: 0, out: 'ActiveState=active\nSubState=running\nMainPID=3210\n' })
    }
    const winDeps: ServeServiceDeps = {
      platform: 'win32',
      env: { APPDATA: join(homeDir, 'AppData', 'Roaming') },
      homeDir,
      uid: 0,
      run: async () => ({ code: 0, out: 'Status: Running\r\nLast Result: 0\r\n' })
    }

    const linuxStatus = await readServeServiceStatus(linuxDeps)
    const winStatus = await readServeServiceStatus(winDeps)

    const requiredKeys = [
      'installed',
      'manager',
      'name',
      'unitPath',
      'verdict',
      'pid',
      'detail',
      'gaveUp'
    ]
    for (const key of requiredKeys) {
      expect(linuxStatus).toHaveProperty(key)
      expect(winStatus).toHaveProperty(key)
    }
    expect(linuxStatus.verdict).toBe('live')
    expect(winStatus.verdict).toBe('live')

    await expect(readServeServiceStatus(linuxDeps, { system: true })).rejects.toThrow(
      /`--system` is only supported on Windows/i
    )
  })
})
