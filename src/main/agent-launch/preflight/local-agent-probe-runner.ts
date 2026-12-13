import { homedir } from 'node:os'
import type { BotAgent } from '../../../shared/bot-types'
import {
  LOCAL_AGENT_PROBE_TIMEOUT_MS,
  LOCAL_AGENT_PROBE_TTL_MS,
  normalizeProbeHostId,
  type LocalAgentProbeResponse,
  type LocalAgentProbeResult
} from '../../../shared/bots/local-agent-probe'
import {
  checkLocalAgentCredentials,
  resolveLocalAgentBinary,
  runLocalAgentVersionProbe,
  type CliVersionProbeOutcome
} from './local-agent-cli-checks'
import {
  getLocalAgentProbeProfile,
  getStaticProbeModels,
  PROBE_AGENT_ORDER,
  type LocalAgentProbeProfile
} from './local-agent-probe-catalog'

export type { CliVersionProbeOutcome }

export type LocalAgentProbeDeps = {
  env?: NodeJS.ProcessEnv
  homeDir?: string
  platform?: NodeJS.Platform
  now?: () => number
  timeoutMs?: number
  ttlMs?: number
  agents?: readonly BotAgent[]
  systemDirs?: readonly string[]
  resolveBinary?: (
    profile: LocalAgentProbeProfile,
    env: NodeJS.ProcessEnv,
    homeDir: string,
    platform: NodeJS.Platform
  ) => Promise<string | null>
  runVersionProbe?: (
    binaryPath: string,
    profile: LocalAgentProbeProfile,
    timeoutMs: number,
    env: NodeJS.ProcessEnv
  ) => Promise<CliVersionProbeOutcome>
  checkCredentials?: (
    profile: LocalAgentProbeProfile,
    env: NodeJS.ProcessEnv,
    homeDir: string
  ) => Promise<{ authenticated: boolean; source?: string }>
}

export type ProbeLocalAgentsInput = {
  hostId?: string
  refresh?: boolean
  deps?: LocalAgentProbeDeps
}

type CacheEntry = {
  response: LocalAgentProbeResponse
  expiresAt: number
}

const MAX_CACHE_HOSTS = 32
const probeCache = new Map<string, CacheEntry>()
const inFlightProbes = new Map<string, Promise<LocalAgentProbeResponse>>()
const latestRunByHost = new Map<string, number>()
let runSequence = 0
let cacheEpoch = 0

export function clearLocalAgentProbeCache(hostId?: string): void {
  if (hostId) {
    const key = normalizeProbeHostId(hostId)
    probeCache.delete(key)
    inFlightProbes.delete(key)
    latestRunByHost.delete(key)
    return
  }
  probeCache.clear()
  inFlightProbes.clear()
  latestRunByHost.clear()
  cacheEpoch += 1
}

async function probeSingleAgent(
  agent: BotAgent,
  hostId: string,
  probedAt: number,
  deps: Required<
    Pick<
      LocalAgentProbeDeps,
      | 'env'
      | 'homeDir'
      | 'platform'
      | 'timeoutMs'
      | 'resolveBinary'
      | 'runVersionProbe'
      | 'checkCredentials'
    >
  >
): Promise<LocalAgentProbeResult> {
  const profile = getLocalAgentProbeProfile(agent)
  const base = {
    agent,
    displayName: profile.displayName,
    hostId,
    models: getStaticProbeModels(agent),
    capabilityTags: [...profile.capabilityTags],
    ...(profile.loginCommand ? { loginCommand: profile.loginCommand } : {}),
    installHint: profile.installHint,
    probedAt
  }

  const binaryPath = await deps.resolveBinary(profile, deps.env, deps.homeDir, deps.platform)
  if (!binaryPath) {
    return { ...base, status: 'missing', authSummary: 'Not installed' }
  }

  const versionOutcome = await deps.runVersionProbe(binaryPath, profile, deps.timeoutMs, deps.env)
  if (versionOutcome.kind === 'timeout') {
    return {
      ...base,
      status: 'error',
      binaryPath,
      authSummary: 'CLI check timed out',
      errorMessage: `Timed out after ${versionOutcome.timeoutMs}ms while probing ${profile.displayName} CLI`
    }
  }
  if (versionOutcome.kind === 'error') {
    return {
      ...base,
      status: 'error',
      binaryPath,
      authSummary: 'CLI check failed',
      errorMessage: versionOutcome.message
    }
  }
  if (versionOutcome.kind === 'needs-auth') {
    return {
      ...base,
      status: 'needs-auth',
      binaryPath,
      authSummary: profile.loginCommand ? `Run \`${profile.loginCommand}\`` : versionOutcome.detail
    }
  }

  const creds = await deps.checkCredentials(profile, deps.env, deps.homeDir)
  if (creds.authenticated) {
    return {
      ...base,
      status: 'ready',
      binaryPath,
      ...(versionOutcome.version ? { version: versionOutcome.version } : {}),
      authSummary: creds.source ?? 'Logged in (local CLI)'
    }
  }
  if (profile.auth.strictAuthClassification) {
    return {
      ...base,
      status: 'needs-auth',
      binaryPath,
      ...(versionOutcome.version ? { version: versionOutcome.version } : {}),
      authSummary: profile.loginCommand
        ? `Run \`${profile.loginCommand}\``
        : 'Sign in locally to enable'
    }
  }
  return {
    ...base,
    status: 'ready',
    binaryPath,
    ...(versionOutcome.version ? { version: versionOutcome.version } : {}),
    authSummary: 'Installed (local CLI)'
  }
}

function storeCacheEntry(hostId: string, response: LocalAgentProbeResponse, ttlMs: number): void {
  if (!probeCache.has(hostId) && probeCache.size >= MAX_CACHE_HOSTS) {
    const oldestKey = probeCache.keys().next().value
    if (oldestKey !== undefined) {
      probeCache.delete(oldestKey)
    }
  }
  probeCache.set(hostId, { response, expiresAt: response.probedAt + ttlMs })
}

export async function probeLocalAgents(
  input: ProbeLocalAgentsInput = {}
): Promise<LocalAgentProbeResponse> {
  const hostId = normalizeProbeHostId(input.hostId)
  const refresh = input.refresh === true
  const customDeps = input.deps
  const now = customDeps?.now ?? Date.now
  const ttlMs = customDeps?.ttlMs ?? LOCAL_AGENT_PROBE_TTL_MS
  const timeoutMs = customDeps?.timeoutMs ?? LOCAL_AGENT_PROBE_TIMEOUT_MS
  const agents = customDeps?.agents ?? PROBE_AGENT_ORDER
  const useInFlightSharing = customDeps === undefined

  if (!refresh) {
    const cached = probeCache.get(hostId)
    if (cached && cached.expiresAt > now()) {
      return { ...cached.response, cached: true }
    }
    if (useInFlightSharing) {
      const pending = inFlightProbes.get(hostId)
      if (pending) {
        return pending
      }
    }
  }

  const runId = ++runSequence
  const epochAtStart = cacheEpoch
  latestRunByHost.set(hostId, runId)

  const resolvedDeps = {
    env: customDeps?.env ?? process.env,
    homeDir: customDeps?.homeDir ?? homedir(),
    platform: customDeps?.platform ?? process.platform,
    timeoutMs,
    resolveBinary:
      customDeps?.resolveBinary ??
      ((profile, env, homeDir, platform) =>
        resolveLocalAgentBinary(profile, env, homeDir, platform, customDeps?.systemDirs)),
    runVersionProbe: customDeps?.runVersionProbe ?? runLocalAgentVersionProbe,
    checkCredentials: customDeps?.checkCredentials ?? checkLocalAgentCredentials
  }

  const execute = (async (): Promise<LocalAgentProbeResponse> => {
    const probedAt = now()
    const results = await Promise.all(
      agents.map((agent) => probeSingleAgent(agent, hostId, probedAt, resolvedDeps))
    )
    const response: LocalAgentProbeResponse = { hostId, probedAt, cached: false, ttlMs, results }
    if (latestRunByHost.get(hostId) === runId && epochAtStart === cacheEpoch) {
      storeCacheEntry(hostId, response, ttlMs)
    }
    return response
  })()

  if (useInFlightSharing) {
    inFlightProbes.set(hostId, execute)
  }
  try {
    return await execute
  } finally {
    if (useInFlightSharing && inFlightProbes.get(hostId) === execute) {
      inFlightProbes.delete(hostId)
    }
  }
}
