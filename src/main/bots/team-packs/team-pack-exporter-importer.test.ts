import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { afterEach, describe, expect, it } from 'vitest'
import type { LocalAgentProbeResult } from '../../../shared/bots/local-agent-probe'
import { computeGateCommandApprovalHash } from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import { assertGateCommandsApproved } from './team-pack-approval-store'
import { exportTeamPackArchive, exportTeamPackToDirectory } from './team-pack-exporter'
import { applyApprovedTeamPack, inspectTeamPackForProject } from './team-pack-importer'

const tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeProbe(
  agent: LocalAgentProbeResult['agent'],
  displayName: string,
  capabilityTags: LocalAgentProbeResult['capabilityTags']
): LocalAgentProbeResult {
  return {
    agent,
    displayName,
    hostId: 'local',
    status: 'ready',
    models: [{ id: `${agent}-default`, label: `${displayName} Default` }],
    capabilityTags,
    probedAt: 1_700_000_000_000
  }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('team-pack exporter & importer', () => {
  it('strips private credentials, host paths, chat logs, and zero-memory fields during export', async () => {
    const root = await createTempDir('orca-team-export-')
    const packDir = join(root, '.orca-team')

    const noisyInput = {
      id: 'portable-squad',
      name: 'Portable Squad',
      version: '1.2.0',
      license: 'MIT',
      leadRole: 'architect',
      hostId: 'private-laptop-uuid',
      chatHistory: [{ text: 'private chat log' }],
      memory: 'MEMORY.md',
      roles: [
        {
          id: 'architect',
          name: 'Architect',
          readOnly: true,
          preferredCapabilities: ['reasoning' as const],
          apiKey: 'sk-ant-hidden-secret-value',
          soulMarkdown: [
            '# Architect',
            'Never leak OPENAI_API_KEY=sk-1234567890abcdef1234',
            'Previously ran at /Users/alice/work/secret-repo and C:\\Users\\alice\\repo',
            'Keep answers concise and evidence-first.'
          ].join('\n')
        },
        {
          id: 'implementer',
          name: 'Implementer',
          readOnly: false,
          preferredCapabilities: ['coding' as const],
          soulMarkdown: '# Implementer\n\nWrite clean typed code.\n'
        },
        {
          id: 'reviewer',
          name: 'Reviewer',
          readOnly: true,
          preferredCapabilities: ['reasoning' as const],
          preferDifferentProviderFrom: 'implementer',
          adversarialLens: 'architecture-correctness',
          soulMarkdown: '# Reviewer\n\nAudit diffs independently.\n'
        }
      ],
      gates: [
        {
          id: 'unit-tests',
          kind: 'command' as const,
          label: 'Run unit tests',
          command: 'pnpm test src/app.test.ts',
          timeoutMs: 60_000,
          required: true
        }
      ]
    }

    const exported = await exportTeamPackToDirectory(noisyInput, packDir)
    expect(exported.ok).toBe(true)
    expect(exported.files).toEqual([
      'gates.yaml',
      'roles/architect.md',
      'roles/implementer.md',
      'roles/reviewer.md',
      'team.yaml'
    ])
    expect(exported.strippedSummary).toEqual(
      expect.arrayContaining([
        'bot-memory',
        'chat-logs',
        'credentials-or-secrets',
        'host-identifiers',
        'personal-host-paths'
      ])
    )

    const architectSoul = await readFile(join(packDir, 'roles', 'architect.md'), 'utf8')
    expect(architectSoul).not.toContain('sk-1234567890')
    expect(architectSoul).not.toContain('/Users/alice')
    expect(architectSoul).not.toContain('C:\\Users\\alice')
    await expect(stat(join(packDir, 'MEMORY.md'))).rejects.toThrow()
  })

  it('exports archive, binds heterogeneously across different hosts, and invalidates approval on 1-char gate edit', async () => {
    const root = await createTempDir('orca-team-roundtrip-')
    const archivePath = join(root, 'squad.orca-team.zip')
    const storePath = join(root, 'approvals.json')
    const clonedPackDir = join(root, 'cloned', '.orca-team')

    await exportTeamPackArchive(
      {
        id: 'cross-host-squad',
        name: 'Cross Host Squad',
        version: '1.0.0',
        leadRole: 'implementer',
        roles: [
          {
            id: 'implementer',
            readOnly: false,
            preferredCapabilities: ['coding'],
            soulMarkdown: '# Implementer\n\nBuild requested changes.\n'
          },
          {
            id: 'reviewer',
            readOnly: true,
            preferredCapabilities: ['reasoning'],
            preferDifferentProviderFrom: 'implementer',
            soulMarkdown: '# Reviewer\n\nCheck edge cases and security.\n'
          }
        ],
        gates: [
          {
            id: 'verify',
            kind: 'command',
            label: 'Verify build',
            command: 'pnpm tc:node',
            timeoutMs: 60_000,
            required: true
          }
        ]
      },
      archivePath
    )

    const hostAProbes = [
      makeProbe('codex', 'Codex', ['coding', 'fast']),
      makeProbe('claude', 'Claude Code', ['reasoning', 'coding'])
    ]
    const hostBProbes = [
      makeProbe('opencode', 'OpenCode', ['coding', 'fast']),
      makeProbe('kimi', 'Kimi CLI', ['reasoning', 'multimodal'])
    ]

    const inspectA = await inspectTeamPackForProject({
      sourcePath: archivePath,
      repoId: 'repo-1',
      hostId: 'host-a',
      probes: hostAProbes,
      approvalStorePath: storePath
    })
    expect(inspectA.requiresGateApproval).toBe(true)
    expect(inspectA.unapprovedGateIds).toEqual(['verify'])
    expect(inspectA.bindingPlan.status).toBe('ready')
    if (inspectA.bindingPlan.status === 'ready') {
      const implA = inspectA.bindingPlan.bindings.find((b) => b.slotId === 'implementer')
      const revA = inspectA.bindingPlan.bindings.find((b) => b.slotId === 'reviewer')
      expect(implA?.agent).not.toBe(revA?.agent)
      expect(inspectA.bindingPlan.heterogeneousCoverage.fullCoverage).toBe(true)
    }

    // Applying without explicit gate approval must fail with E_GATE_APPROVAL_STALE.
    await expect(
      applyApprovedTeamPack({
        sourcePath: archivePath,
        repoId: 'repo-1',
        hostId: 'host-a',
        probes: hostAProbes,
        approvedGateCommandHashes: {},
        approvalStorePath: storePath
      })
    ).rejects.toMatchObject({ code: 'E_GATE_APPROVAL_STALE' })

    // Explicit approval with the reviewed SHA-256 hash succeeds and materializes destination pack.
    const verifiedHash = computeGateCommandApprovalHash('pnpm tc:node')
    const applied = await applyApprovedTeamPack({
      sourcePath: archivePath,
      repoId: 'repo-1',
      hostId: 'host-a',
      probes: hostAProbes,
      approvedGateCommandHashes: { verify: verifiedHash },
      approvalStorePath: storePath,
      destinationPackDir: clonedPackDir
    })
    expect(applied.ok).toBe(true)
    expect(applied.approvedGates).toHaveLength(1)

    // Unmodified gate command passes stored fingerprint check.
    await expect(
      assertGateCommandsApproved(storePath, {
        repoId: 'repo-1',
        hostId: 'host-a',
        gates: [{ id: 'verify', label: 'Verify build', command: 'pnpm tc:node' }]
      })
    ).resolves.toBeUndefined()

    // On Host B (different installed CLIs), the exact same archive maps heterogeneously to Host B's agents.
    const inspectB = await inspectTeamPackForProject({
      sourcePath: archivePath,
      repoId: 'repo-1',
      hostId: 'host-b',
      probes: hostBProbes,
      approvalStorePath: storePath
    })
    expect(inspectB.bindingPlan.status).toBe('ready')
    if (inspectB.bindingPlan.status === 'ready') {
      const agentsB = new Set(inspectB.bindingPlan.bindings.map((b) => b.agent))
      expect(agentsB).toEqual(new Set(['opencode', 'kimi']))
    }

    // Simulate `git pull` mutating just 1 character of gates.yaml command -> immediately stale!
    await writeFile(
      join(clonedPackDir, 'gates.yaml'),
      [
        'schemaVersion: 1',
        'gates:',
        '  - id: verify',
        '    kind: command',
        '    label: Verify build',
        '    command: "pnpm tc:node "',
        '    timeoutMs: 60000',
        '    required: true',
        ''
      ].join('\n'),
      'utf8'
    )

    const staleInspect = await inspectTeamPackForProject({
      sourcePath: clonedPackDir,
      repoId: 'repo-1',
      hostId: 'host-a',
      probes: hostAProbes,
      approvalStorePath: storePath
    })
    expect(staleInspect.requiresGateApproval).toBe(true)
    expect(staleInspect.staleGateIds).toEqual(['verify'])
    expect(staleInspect.gateReviews[0]?.approvalStatus).toBe('stale')

    await expect(
      assertGateCommandsApproved(storePath, {
        repoId: 'repo-1',
        hostId: 'host-a',
        gates: [{ id: 'verify', label: 'Verify build', command: 'pnpm tc:node ' }]
      })
    ).rejects.toSatisfy(
      (error: unknown) =>
        error instanceof OrcaDiagnosticError && error.code === 'E_GATE_APPROVAL_STALE'
    )
  })

  it('rejects malicious zip archives containing traversal or MEMORY.md entries', async () => {
    const root = await createTempDir('orca-team-badzip-')
    const badZipPath = join(root, 'malicious.orca-team.zip')
    const bytes = zipSync({
      '.orca-team/team.yaml': strToU8('schemaVersion: 1\n'),
      '.orca-team/MEMORY.md': strToU8('secret memory\n')
    })
    await writeFile(badZipPath, bytes)

    await expect(
      inspectTeamPackForProject({
        sourcePath: badZipPath,
        repoId: 'repo-x',
        probes: [makeProbe('claude', 'Claude Code', ['reasoning'])],
        approvalStorePath: join(root, 'approvals.json')
      })
    ).rejects.toMatchObject({ code: 'E_AGENDA_INVALID' })
  })
})
