import { accessSync, constants } from 'node:fs'
import { dirname, join, win32 } from 'node:path'
import { RuntimeClientError } from '../runtime/connection/types'

const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/
const WINDOWS_UNC_PATH = /^\\\\[^\\/\s]+\\[^\\/\s]+/
const FORBIDDEN_LAUNCHER_PATTERN =
  /(?:^|[\\/])(?:cmd|powershell|pwsh)\.exe$|\.(?:cmd|bat|ps1|vbs|js)$/i

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      return true
    }
  }
  return false
}

function hasInvalidXmlControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if ((code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      return true
    }
  }
  return false
}

function isWindowsStylePath(targetPath: string): boolean {
  return (
    WINDOWS_DRIVE_PATH.test(targetPath) ||
    WINDOWS_UNC_PATH.test(targetPath) ||
    targetPath.includes('\\')
  )
}

export function joinPlatformPath(base: string, ...segments: string[]): string {
  return isWindowsStylePath(base) ? win32.join(base, ...segments) : join(base, ...segments)
}

export function dirnamePlatformPath(targetPath: string): string {
  return isWindowsStylePath(targetPath) ? win32.dirname(targetPath) : dirname(targetPath)
}

export function assertNoControlChars(value: string, label: string): void {
  if (hasControlChar(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `${label} must not contain control characters or newlines.`
    )
  }
}

/** Reject relative paths, control chars, and console-flashing script/shell wrappers. */
export function assertSafeWindowsLauncherPath(command: string): string {
  const trimmed = command.trim()
  if (!trimmed || trimmed !== command) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Windows service command must be a non-empty path without leading or trailing whitespace.'
    )
  }
  assertNoControlChars(trimmed, 'Windows service command')
  const isAbsolutePath =
    WINDOWS_DRIVE_PATH.test(trimmed) || WINDOWS_UNC_PATH.test(trimmed) || trimmed.startsWith('/')
  if (!isAbsolutePath) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--command must be an absolute path to the native Orca CLI launcher (orca.exe): ${command}`
    )
  }
  if (FORBIDDEN_LAUNCHER_PATTERN.test(trimmed)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Windows background service refuses console/script wrapper "${command}". Point --command to the native windowless orca.exe launcher instead.`
    )
  }
  return trimmed
}

/** Microsoft CRT CommandLineToArgvW quoting for CreateProcess, Task Scheduler, and sc.exe binPath. */
export function quoteWindowsArg(value: string): string {
  assertNoControlChars(value, 'Windows service argument')
  if (value.length === 0) {
    return '""'
  }
  if (!/[\s"]/.test(value)) {
    return value
  }
  let quoted = '"'
  let backslashes = 0
  for (const ch of value) {
    if (ch === '\\') {
      backslashes += 1
    } else if (ch === '"') {
      quoted += `${'\\'.repeat(backslashes * 2 + 1)}"`
      backslashes = 0
    } else {
      quoted += `${'\\'.repeat(backslashes)}${ch}`
      backslashes = 0
    }
  }
  quoted += `${'\\'.repeat(backslashes * 2)}"`
  return quoted
}

export function formatWindowsCommandLine(args: readonly string[]): string {
  return args.map(quoteWindowsArg).join(' ')
}

export function buildWindowsServiceBinPath(command: string, args: readonly string[]): string {
  const safeCommand = assertSafeWindowsLauncherPath(command)
  return formatWindowsCommandLine([safeCommand, ...args])
}

export function escapeWindowsXml(value: string): string {
  if (hasInvalidXmlControlChar(value)) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Windows Task Scheduler XML field contains forbidden control characters.'
    )
  }
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export function resolveWindowsUserDataPaths(
  env: NodeJS.ProcessEnv,
  homeDir: string
): { userDataPath: string; defaultUserDataPath: string } {
  const appData = env.APPDATA || joinPlatformPath(homeDir, 'AppData', 'Roaming')
  const defaultUserDataPath = joinPlatformPath(appData, 'orca')
  const explicit = env.ORCA_USER_DATA_PATH?.trim()
  return {
    userDataPath: explicit || defaultUserDataPath,
    defaultUserDataPath
  }
}

export function resolveWindowsServiceCommand(
  explicit: string | null,
  env: NodeJS.ProcessEnv,
  fileExists: (candidate: string) => boolean = (candidate) => {
    try {
      accessSync(candidate, constants.F_OK)
      return true
    } catch {
      return false
    }
  }
): string {
  if (explicit) {
    return assertSafeWindowsLauncherPath(explicit)
  }
  const candidates: string[] = []
  const appExe = env.ORCA_APP_EXECUTABLE?.trim()
  if (appExe) {
    candidates.push(joinPlatformPath(dirnamePlatformPath(appExe), 'resources', 'bin', 'orca.exe'))
  }
  const localAppData = env.LOCALAPPDATA?.trim()
  if (localAppData) {
    candidates.push(
      joinPlatformPath(localAppData, 'Programs', 'Orca Clear', 'resources', 'bin', 'orca.exe'),
      joinPlatformPath(localAppData, 'Programs', 'Orca', 'resources', 'bin', 'orca.exe')
    )
  }
  const rawPath = env.PATH ?? env.Path ?? ''
  const pathDelimiter = rawPath.includes(';') ? ';' : ':'
  for (const dir of rawPath.split(pathDelimiter)) {
    const trimmed = dir.trim()
    if (trimmed) {
      candidates.push(joinPlatformPath(trimmed, 'orca.exe'))
    }
  }
  for (const candidate of candidates) {
    if (!FORBIDDEN_LAUNCHER_PATTERN.test(candidate) && fileExists(candidate)) {
      return assertSafeWindowsLauncherPath(candidate)
    }
  }
  throw new RuntimeClientError(
    'cli_not_found',
    'Could not locate the native Windows Orca CLI launcher (`orca.exe`). Install the Orca desktop app or pass `--command <absolute path to orca.exe>`.'
  )
}
