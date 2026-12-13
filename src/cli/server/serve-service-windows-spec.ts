import { createHash } from 'node:crypto'
import { RuntimeClientError } from '../runtime/connection/types'
import { resolveServeBindValue } from '../runtime/commands/serve-bind-flag'
import { serveServiceArgs } from '../runtime/serve/supervision/serve-service-unit'
import {
  assertNoControlChars,
  assertSafeWindowsLauncherPath,
  buildWindowsServiceBinPath,
  escapeWindowsXml,
  formatWindowsCommandLine,
  joinPlatformPath
} from './serve-service-windows-quoting'

export type WindowsServeServiceManager = 'windows-task-scheduler' | 'windows-service'
export type WindowsServeServiceMode = 'user' | 'system'

export type WindowsServeServiceSpec = {
  manager: WindowsServeServiceManager
  mode: WindowsServeServiceMode
  name: string
  taskPath: string | null
  displayName: string
  unitPath: string
  logPath: string
  command: string
  args: string[]
  workingDirectory: string
  binPath: string
  content: string
}

export type WindowsServeServiceInput = {
  homeDir: string
  command: string
  userDataPath: string
  defaultUserDataPath: string
  system?: boolean
  port?: string | null
  bind?: string | null
  pairingAddress?: string | null
  allowPublic?: boolean
  refusePublic?: boolean
}

export type WindowsServiceQueryParsed = {
  registered: boolean
  verdict: 'live' | 'exited' | 'unverifiable'
  pid: number | null
  detail: string
  lastExitCode: number | null
}

const SAFE_SERVICE_NAME_PATTERN = /^OrcaServe(?:-[0-9a-f]{8})?$/

function profileSuffix(userDataPath: string, defaultUserDataPath: string): string {
  const normalizedUser = userDataPath.replaceAll('/', '\\').toLowerCase()
  const normalizedDefault = defaultUserDataPath.replaceAll('/', '\\').toLowerCase()
  if (normalizedUser === normalizedDefault) {
    return ''
  }
  return createHash('sha256').update(userDataPath).digest('hex').slice(0, 8)
}

export function renderWindowsTaskSchedulerXml(params: {
  taskPath: string
  description: string
  command: string
  args: readonly string[]
  workingDirectory: string
}): string {
  assertNoControlChars(params.taskPath, 'Task path')
  const safeCommand = assertSafeWindowsLauncherPath(params.command)
  const argumentsText = formatWindowsCommandLine(params.args)
  assertNoControlChars(params.workingDirectory, 'Working directory')

  return `<?xml version="1.0" encoding="UTF-8"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Author>Orca</Author>
    <Description>${escapeWindowsXml(params.description)}</Description>
    <URI>${escapeWindowsXml(params.taskPath)}</URI>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
    </LogonTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>true</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeWindowsXml(safeCommand)}</Command>
      <Arguments>${escapeWindowsXml(argumentsText)}</Arguments>
      <WorkingDirectory>${escapeWindowsXml(params.workingDirectory)}</WorkingDirectory>
    </Exec>
  </Actions>
</Task>
`
}

export function renderWindowsServeService(
  input: WindowsServeServiceInput
): WindowsServeServiceSpec {
  const safeCommand = assertSafeWindowsLauncherPath(input.command)
  assertNoControlChars(input.userDataPath, 'userDataPath')
  const suffix = profileSuffix(input.userDataPath, input.defaultUserDataPath)
  const name = suffix ? `OrcaServe-${suffix}` : 'OrcaServe'
  if (!SAFE_SERVICE_NAME_PATTERN.test(name)) {
    throw new RuntimeClientError('invalid_argument', `Invalid Windows service name: ${name}`)
  }
  const bind =
    input.bind === null || input.bind === undefined ? null : resolveServeBindValue(input.bind)
  const args = [
    ...serveServiceArgs({
      port: input.port,
      bind,
      pairingAddress: input.pairingAddress,
      allowPublic: input.allowPublic,
      refusePublic: input.refusePublic
    }),
    ...(suffix ? [`--user-data-dir=${input.userDataPath}`] : [])
  ]
  for (const arg of args) {
    assertNoControlChars(arg, 'serve service argument')
  }
  const mode: WindowsServeServiceMode = input.system ? 'system' : 'user'
  const manager: WindowsServeServiceManager = input.system
    ? 'windows-service'
    : 'windows-task-scheduler'
  const taskPath = input.system ? null : `\\Orca\\${name}`
  const displayName = suffix ? `Orca Server (${suffix})` : 'Orca Server'
  const workingDirectory = input.userDataPath
  const logPath = joinPlatformPath(input.userDataPath, 'logs', `${name}.log`)
  const binPath = buildWindowsServiceBinPath(safeCommand, args)

  if (mode === 'user') {
    const unitPath = joinPlatformPath(input.userDataPath, 'service', `${name}.task.xml`)
    return {
      manager,
      mode,
      name,
      taskPath,
      displayName,
      unitPath,
      logPath,
      command: safeCommand,
      args,
      workingDirectory,
      binPath,
      content: renderWindowsTaskSchedulerXml({
        taskPath: taskPath as string,
        description: 'Orca server background host (orca serve --supervise)',
        command: safeCommand,
        args,
        workingDirectory
      })
    }
  }

  const unitPath = joinPlatformPath(input.userDataPath, 'service', `${name}.service.json`)
  const content = `${JSON.stringify(
    {
      manager,
      mode,
      serviceName: name,
      displayName,
      binPath,
      command: safeCommand,
      args,
      startType: 'auto',
      recovery: 'reset=900 actions=restart/10000/restart/30000/restart/60000',
      logPath
    },
    null,
    2
  )}\n`
  return {
    manager,
    mode,
    name,
    taskPath: null,
    displayName,
    unitPath,
    logPath,
    command: safeCommand,
    args,
    workingDirectory,
    binPath,
    content
  }
}

export function buildWindowsServiceScCommands(spec: WindowsServeServiceSpec): {
  create: string[]
  config: string[]
  failure: string[]
  description: string[]
  start: string[]
  stop: string[]
  delete: string[]
  query: string[]
} {
  return {
    create: [
      'create',
      spec.name,
      'binPath=',
      spec.binPath,
      'start=',
      'auto',
      'DisplayName=',
      spec.displayName
    ],
    config: [
      'config',
      spec.name,
      'binPath=',
      spec.binPath,
      'start=',
      'auto',
      'DisplayName=',
      spec.displayName
    ],
    failure: [
      'failure',
      spec.name,
      'reset=',
      '900',
      'actions=',
      'restart/10000/restart/30000/restart/60000'
    ],
    description: [
      'description',
      spec.name,
      'Orca server background service (orca serve --supervise)'
    ],
    start: ['start', spec.name],
    stop: ['stop', spec.name],
    delete: ['delete', spec.name],
    query: ['queryex', spec.name]
  }
}
