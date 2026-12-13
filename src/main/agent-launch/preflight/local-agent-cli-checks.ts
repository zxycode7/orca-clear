import { access, constants as fsConstants, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from '@orca/process-host'
import { parseCliVersion } from '../../../shared/app-lifecycle/identity/app-version'
import {
  getExecutableNames,
  stripWindowsPathQuotes
} from '../../../shared/shell/command-resolution/node-cli-command-resolution'
import { getSystemCliInstallDirectories } from '../../../shared/shell/command-resolution/system-cli-install-dirs'
import { isRunnableWindowsAppExecutionAlias } from '../../../shared/shell/command-resolution/windows-app-execution-alias'
import type {
  LocalAgentCredentialFileRule,
  LocalAgentProbeProfile
} from './local-agent-probe-catalog'

export type CliVersionProbeOutcome =
  | { kind: 'ok'; version?: string }
  | { kind: 'needs-auth'; detail: string }
  | { kind: 'timeout'; timeoutMs: number }
  | { kind: 'error'; message: string }

const AUTH_ERROR_PATTERN =
  /\b(not logged in|login required|authentication required|unauthenticated|unauthorized|please log ?in|sign in)\b/i
const USAGE_EXIT_PATTERN =
  /\b(usage:|unknown flag|unrecognized option|invalid option|unknown option)\b/i

function readEnvValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const direct = env[key]
  if (direct !== undefined) {
    return direct
  }
  const lower = key.toLowerCase()
  return Object.entries(env).find(([entryKey]) => entryKey.toLowerCase() === lower)?.[1]
}

async function isExecutableCandidate(candidate: string, isWin: boolean): Promise<boolean> {
  try {
    const stats = await stat(candidate)
    if (stats.isDirectory()) {
      return false
    }
    if (isWin) {
      return stats.isFile()
    }
    await access(candidate, fsConstants.X_OK)
    return true
  } catch (error) {
    return isWin ? isRunnableWindowsAppExecutionAlias(candidate, error) : false
  }
}

async function findCommandBinary(
  command: string,
  env: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  systemDirsOverride?: readonly string[]
): Promise<string | null> {
  const isWin = platform === 'win32'
  const pathApi = isWin ? path.win32 : path.posix
  const rawPath = readEnvValue(env, 'PATH') ?? ''
  const pathDirs = rawPath
    .split(isWin ? ';' : ':')
    .map((dir) => (isWin ? stripWindowsPathQuotes(dir.trim()) : dir.trim()))
    .filter((dir) => dir.length > 0 && pathApi.isAbsolute(dir))
  const systemDirs = (
    systemDirsOverride ?? getSystemCliInstallDirectories(platform, homeDir)
  ).filter((dir) => pathApi.isAbsolute(dir))
  const searchDirs = [...new Set([...pathDirs, ...systemDirs])]
  const names = isWin ? getExecutableNames('win32', command) : [command]

  for (const dir of searchDirs) {
    for (const name of names) {
      const candidate = pathApi.join(dir, name)
      if (await isExecutableCandidate(candidate, isWin)) {
        return candidate
      }
    }
  }
  return null
}

export async function resolveLocalAgentBinary(
  profile: LocalAgentProbeProfile,
  env: NodeJS.ProcessEnv,
  homeDir: string,
  platform: NodeJS.Platform,
  systemDirsOverride?: readonly string[]
): Promise<string | null> {
  for (const required of profile.requiredCommands) {
    if (!(await findCommandBinary(required, env, homeDir, platform, systemDirsOverride))) {
      return null
    }
  }
  for (const cmd of profile.detectCommands) {
    const found = await findCommandBinary(cmd, env, homeDir, platform, systemDirsOverride)
    if (found) {
      return found
    }
  }
  return null
}

export async function runLocalAgentVersionProbe(
  binaryPath: string,
  profile: LocalAgentProbeProfile,
  timeoutMs: number,
  env: NodeJS.ProcessEnv
): Promise<CliVersionProbeOutcome> {
  try {
    const result = await runProcess({
      program: binaryPath,
      args: ['--version'],
      env,
      timeoutMs,
      terminationBarrier: true,
      maxOutputBytes: 4_096,
      killOnOutputLimit: true
    })
    if (result.timedOut) {
      return { kind: 'timeout', timeoutMs }
    }
    const combined = `${result.stdout}\n${result.stderr}`.trim()
    const version = parseCliVersion(combined) ?? undefined
    if (result.code === 0) {
      return { kind: 'ok', version }
    }
    if (AUTH_ERROR_PATTERN.test(combined)) {
      return { kind: 'needs-auth', detail: combined.split(/\r?\n/u)[0] ?? 'Sign-in required' }
    }
    if (USAGE_EXIT_PATTERN.test(combined)) {
      return { kind: 'ok', version }
    }
    const snippet = combined.replace(/\s+/gu, ' ').slice(0, 140)
    const reason = snippet || `exited with code ${result.code ?? result.signal ?? 'unknown'}`
    return { kind: 'error', message: `${profile.displayName} CLI failed check (${reason})` }
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''
    if (code === 'EACCES') {
      return {
        kind: 'error',
        message: `${profile.displayName} CLI is not executable (permission denied)`
      }
    }
    return { kind: 'error', message: `${profile.displayName} CLI failed to start` }
  }
}

function hasTruthyJsonKey(record: unknown, keys: readonly string[]): boolean {
  if (typeof record !== 'object' || record === null) {
    return false
  }
  const obj = record as Record<string, unknown>
  return keys.some((key) => {
    const value = obj[key]
    if (typeof value === 'string') {
      return value.trim().length > 0
    }
    if (typeof value === 'object' && value !== null) {
      return Object.keys(value).length > 0
    }
    return Boolean(value)
  })
}

async function credentialFilePresent(
  rule: LocalAgentCredentialFileRule,
  env: NodeJS.ProcessEnv,
  homeDir: string
): Promise<boolean> {
  const overrideDir = rule.dirEnvVar ? readEnvValue(env, rule.dirEnvVar)?.trim() : undefined
  const filePath = overrideDir
    ? path.join(overrideDir, path.basename(rule.relPath))
    : path.join(homeDir, rule.relPath)
  try {
    const stats = await stat(filePath)
    if (!stats.isFile() || stats.size === 0) {
      return false
    }
    if (!rule.requiredAnyJsonKey?.length) {
      return true
    }
    const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'))
    return hasTruthyJsonKey(parsed, rule.requiredAnyJsonKey)
  } catch {
    return false
  }
}

export async function checkLocalAgentCredentials(
  profile: LocalAgentProbeProfile,
  env: NodeJS.ProcessEnv,
  homeDir: string
): Promise<{ authenticated: boolean; source?: string }> {
  for (const envVar of profile.auth.envVars) {
    const value = readEnvValue(env, envVar)
    if (value && value.trim().length > 0) {
      return { authenticated: true, source: `Configured via ${envVar}` }
    }
  }
  for (const rule of profile.auth.homeFiles ?? []) {
    if (await credentialFilePresent(rule, env, homeDir)) {
      return { authenticated: true, source: 'Logged in (local CLI)' }
    }
  }
  return { authenticated: false }
}
