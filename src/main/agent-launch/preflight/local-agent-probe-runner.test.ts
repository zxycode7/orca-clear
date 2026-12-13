import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  LOCAL_AGENT_PROBE_TTL_MS,
  LocalAgentProbeResponseSchema
} from '../../../shared/bots/local-agent-probe'
import {
  clearLocalAgentProbeCache,
  probeLocalAgents,
  type CliVersionProbeOutcome
} from './local-agent-probe-runner'

const isPosix = process.platform !== 'win32'

async function writeExecutable(filePath: string, content: string): Promise<void> {
  await writeFile(filePath, content, 'utf8')
  await chmod(filePath, 0o755)
}

describe('local-agent-probe-runner', () => {
  let sandboxRoot: string
  let binDir: string
  let homeDir: string

  beforeEach(async () => {
    clearLocalAgentProbeCache()
    sandboxRoot = await mkdtemp(path.join(tmpdir(), 'orca-local-agent-probe-'))
    binDir = path.join(sandboxRoot, 'bin')
    homeDir = path.join(sandboxRoot, 'home')
    await mkdir(binDir, { recursive: true })
    await mkdir(homeDir, { recursive: true })
  })

  afterEach(async () => {
    clearLocalAgentProbeCache()
    await rm(sandboxRoot, { recursive: true, force: true })
  })

  it.runIf(isPosix)(
    'probes installed, signed-out, missing, and hanging CLIs in parallel with per-CLI timeout isolation',
    async () => {
      await writeExecutable(path.join(binDir, 'claude'), '#!/bin/sh\necho "2.1.42 (Claude Code)"\n')
      await writeExecutable(path.join(binDir, 'codex'), '#!/bin/sh\necho "codex-cli 0.28.0"\n')
      await writeExecutable(path.join(binDir, 'cursor-agent'), '#!/bin/sh\n/bin/sleep 10\n')
      await writeExecutable(path.join(binDir, 'opencode'), '#!/bin/sh\necho "opencode 1.4.0"\n')

      await writeFile(
        path.join(homeDir, '.claude.json'),
        JSON.stringify({ oauthAccount: { emailAddress: 'dev@example.com' } }),
        'utf8'
      )

      const response = await probeLocalAgents({
        hostId: 'local',
        refresh: true,
        deps: {
          agents: ['claude', 'codex', 'kimi', 'cursor', 'opencode'],
          env: { PATH: binDir, HOME: homeDir },
          homeDir,
          platform: process.platform,
          systemDirs: [],
          timeoutMs: 1_200,
          now: () => 1_700_000_000_000
        }
      })

      expect(LocalAgentProbeResponseSchema.parse(response)).toEqual(response)
      expect(response.cached).toBe(false)
      expect(response.hostId).toBe('local')

      const byAgent = new Map(response.results.map((entry) => [entry.agent, entry]))

      const claude = byAgent.get('claude')!
      expect(claude).toMatchObject({
        status: 'ready',
        version: '2.1.42',
        binaryPath: path.join(binDir, 'claude'),
        authSummary: 'Logged in (local CLI)'
      })
      expect(claude.models.length).toBeGreaterThan(0)
      expect(claude.models.some((model) => model.supportsReasoningEffort === true)).toBe(true)

      const codex = byAgent.get('codex')!
      expect(codex).toMatchObject({
        status: 'needs-auth',
        version: '0.28.0',
        binaryPath: path.join(binDir, 'codex'),
        loginCommand: 'codex login',
        authSummary: 'Run `codex login`'
      })

      const kimi = byAgent.get('kimi')!
      expect(kimi.status).toBe('missing')
      expect(kimi.binaryPath).toBeUndefined()
      expect(kimi.installHint).toContain('kimi-cli')

      const cursor = byAgent.get('cursor')!
      expect(cursor.status).toBe('error')
      expect(cursor.binaryPath).toBe(path.join(binDir, 'cursor-agent'))
      expect(cursor.errorMessage).toContain('Timed out after 1200ms')

      const opencode = byAgent.get('opencode')!
      expect(opencode.status).toBe('ready')
      expect(opencode.version).toBe('1.4.0')
      expect(opencode.authSummary).toBe('Installed (local CLI)')
    }
  )

  it('recognizes CODEX_HOME auth.json and environment API keys', async () => {
    const customCodexHome = path.join(sandboxRoot, 'codex-home')
    await mkdir(customCodexHome, { recursive: true })
    await writeFile(
      path.join(customCodexHome, 'auth.json'),
      JSON.stringify({ tokens: { access_token: 'tok-local' } }),
      'utf8'
    )

    const response = await probeLocalAgents({
      hostId: 'local',
      refresh: true,
      deps: {
        agents: ['codex', 'dsh'],
        env: { CODEX_HOME: customCodexHome, DEEPSEEK_API_KEY: 'ds-local-key' },
        homeDir,
        resolveBinary: async (profile) => `/mock/bin/${profile.detectCommands[0]}`,
        runVersionProbe: async (): Promise<CliVersionProbeOutcome> => ({
          kind: 'ok',
          version: '1.2.3'
        }),
        now: () => 1_700_000_000_000
      }
    })

    const codex = response.results.find((entry) => entry.agent === 'codex')!
    const dsh = response.results.find((entry) => entry.agent === 'dsh')!
    expect(codex.status).toBe('ready')
    expect(codex.authSummary).toBe('Logged in (local CLI)')
    expect(dsh.status).toBe('ready')
    expect(dsh.authSummary).toBe('Configured via DEEPSEEK_API_KEY')
  })

  it('caches results for the 60s TTL and invalidates cleanly on refresh or expiry', async () => {
    let clock = 10_000
    let probeCalls = 0
    const deps = {
      agents: ['claude'] as const,
      env: { ANTHROPIC_API_KEY: 'sk-ant-local' },
      homeDir,
      now: () => clock,
      resolveBinary: async () => {
        probeCalls += 1
        return '/mock/bin/claude'
      },
      runVersionProbe: async (): Promise<CliVersionProbeOutcome> => ({
        kind: 'ok',
        version: `2.0.${probeCalls}`
      })
    }

    const first = await probeLocalAgents({ hostId: 'local', deps })
    expect(first.cached).toBe(false)
    expect(first.ttlMs).toBe(LOCAL_AGENT_PROBE_TTL_MS)
    expect(first.results[0]?.version).toBe('2.0.1')
    expect(probeCalls).toBe(1)

    clock += 30_000
    const second = await probeLocalAgents({ hostId: 'local', deps })
    expect(second.cached).toBe(true)
    expect(second.results[0]?.version).toBe('2.0.1')
    expect(probeCalls).toBe(1)

    clock += 1_000
    const refreshed = await probeLocalAgents({ hostId: 'local', refresh: true, deps })
    expect(refreshed.cached).toBe(false)
    expect(refreshed.results[0]?.version).toBe('2.0.2')
    expect(probeCalls).toBe(2)

    clock += LOCAL_AGENT_PROBE_TTL_MS + 1
    const afterExpiry = await probeLocalAgents({ hostId: 'local', deps })
    expect(afterExpiry.cached).toBe(false)
    expect(afterExpiry.results[0]?.version).toBe('2.0.3')
    expect(probeCalls).toBe(3)
  })
})
