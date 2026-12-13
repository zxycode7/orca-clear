import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  computeEvidenceVerdict,
  type EvidenceAdversarialEntry,
  type EvidenceGateEntry
} from '../../shared/bots/evidence-bundle'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { createBotsEvidenceRpcMethods } from '../runtime/rpc/methods/bots-evidence-methods'
import type { RpcContext } from '../runtime/rpc/core'
import {
  AGENDA_ARTIFACTS_DIR_NAME,
  assembleEvidenceBundle,
  computeEvidenceChangeStats,
  computeEvidenceRiskSpotlight,
  listEvidenceBundles,
  parseGitNumstatOutput,
  readEvidenceBundle,
  type EvidenceChangedFileInput
} from './project-evidence-assembler'

const tempDirs: string[] = []

async function createSandbox() {
  const root = await mkdtemp(join(tmpdir(), 'orca-evidence-test-'))
  tempDirs.push(root)
  const userDataDir = join(root, 'user-data')
  const workspaceDir = join(root, 'workspace')
  const outsideDir = join(root, 'outside')
  await Promise.all([
    mkdir(userDataDir, { recursive: true }),
    mkdir(join(userDataDir, AGENDA_ARTIFACTS_DIR_NAME, 'grp-1', 'plan-1'), { recursive: true }),
    mkdir(join(workspaceDir, 'screenshots'), { recursive: true }),
    mkdir(outsideDir, { recursive: true })
  ])
  return { root, userDataDir, workspaceDir, outsideDir }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('computeEvidenceVerdict invariants', () => {
  const passedGate: EvidenceGateEntry = {
    itemNumber: 1,
    gateLabel: 'pnpm tc:node',
    required: true,
    status: 'passed',
    durationMs: 420
  }

  const approveReview: EvidenceAdversarialEntry = {
    reviewerName: 'Claude Reviewer',
    agent: 'claude',
    model: 'claude-opus-4-6',
    lens: 'architecture-correctness',
    heterogeneous: true,
    verdict: 'approve',
    blockingCount: 0,
    warningCount: 0
  }

  it('never marks ready-to-accept when a required gate fails or times out', () => {
    expect(
      computeEvidenceVerdict(
        [passedGate, { ...passedGate, itemNumber: 2, status: 'failed' }],
        [approveReview]
      )
    ).toBe('blocked')

    expect(
      computeEvidenceVerdict(
        [{ ...passedGate, status: 'timed-out', required: undefined }],
        [approveReview]
      )
    ).toBe('blocked')
  })

  it('never marks ready-to-accept when adversarial review has blocking findings or requests changes', () => {
    expect(
      computeEvidenceVerdict(
        [passedGate],
        [{ ...approveReview, blockingCount: 1, verdict: 'approve' }]
      )
    ).toBe('blocked')

    expect(
      computeEvidenceVerdict(
        [passedGate],
        [{ ...approveReview, blockingCount: 0, verdict: 'request-changes' }]
      )
    ).toBe('blocked')
  })

  it('marks needs-attention for warnings, abstentions, skipped required gates, failed optional gates, or zero gates', () => {
    expect(computeEvidenceVerdict([], undefined)).toBe('needs-attention')
    expect(
      computeEvidenceVerdict([passedGate, { ...passedGate, itemNumber: 2, status: 'skipped' }])
    ).toBe('needs-attention')
    expect(
      computeEvidenceVerdict([
        passedGate,
        { ...passedGate, itemNumber: 2, required: false, status: 'failed' }
      ])
    ).toBe('needs-attention')
    expect(computeEvidenceVerdict([passedGate], [{ ...approveReview, warningCount: 1 }])).toBe(
      'needs-attention'
    )
    expect(computeEvidenceVerdict([passedGate], [{ ...approveReview, verdict: 'abstain' }])).toBe(
      'needs-attention'
    )
  })

  it('returns ready-to-accept only when required gates pass and adversarial review is clean', () => {
    expect(computeEvidenceVerdict([passedGate], [approveReview])).toBe('ready-to-accept')
    expect(
      computeEvidenceVerdict(
        [passedGate, { ...passedGate, itemNumber: 2, required: false, status: 'skipped' }],
        [approveReview]
      )
    ).toBe('ready-to-accept')
  })
})

describe('deterministic risk spotlight and git numstat parsing', () => {
  it('ranks top 5 risk files deterministically using static path and hunk rules', () => {
    const files: EvidenceChangedFileInput[] = [
      { path: 'src/renderer/components/Button.tsx', additions: 120, deletions: 80 }, // 200 lines: not > 200
      { path: 'src/renderer/components/LargeRewrite.tsx', additions: 150, deletions: 60 }, // 210 lines: large-rewrite
      { path: 'src/main/auth/session-guard.ts', additions: 180, deletions: 50 }, // auth-or-security + large-rewrite
      { path: 'src/db/migrations/0042_add_tokens.sql', additions: 40, deletions: 0 }, // schema-change + auth-or-security
      { path: 'src/shared/rpc-contract/evidence.ts', additions: 90, deletions: 10 }, // public-api
      { path: 'src/legacy/deprecated-handler.ts', additions: 0, deletions: 45, status: 'deleted' }, // deleted-file
      { path: 'src/shared/schema/user-schema.ts', additions: 12, deletions: 4 }, // schema-change
      { path: 'README.md', additions: 10, deletions: 2 } // no risk signals
    ]

    expect(computeEvidenceChangeStats(files)).toEqual({
      filesChanged: 8,
      additions: 602,
      deletions: 251
    })

    const spotlight = computeEvidenceRiskSpotlight(files)
    expect(spotlight).toHaveLength(5)
    expect(spotlight.map((entry) => entry.path)).toEqual([
      'src/db/migrations/0042_add_tokens.sql',
      'src/main/auth/session-guard.ts',
      'src/shared/schema/user-schema.ts',
      'src/shared/rpc-contract/evidence.ts',
      'src/legacy/deprecated-handler.ts'
    ])
    expect(spotlight[0]!.reasons).toEqual(['auth-or-security', 'schema-change'])
    expect(spotlight[1]!.reasons).toEqual(['auth-or-security', 'large-rewrite'])
    expect(spotlight.some((entry) => entry.path.endsWith('Button.tsx'))).toBe(false)
    expect(spotlight.some((entry) => entry.path === 'README.md')).toBe(false)
  })

  it('parses NUL-delimited git numstat and name-status including renames, deletions, and binaries', () => {
    const numstatZ = [
      '14\t3\tsrc/main/auth/login.ts',
      '0\t42\tsrc/old/removed.ts',
      '-\t-\tassets/logo.png',
      '5\t2\t',
      'src/old name.ts',
      'src/new name.ts',
      ''
    ].join('\0')
    const nameStatusZ = [
      'M',
      'src/main/auth/login.ts',
      'D',
      'src/old/removed.ts',
      'A',
      'assets/logo.png',
      'R100',
      'src/old name.ts',
      'src/new name.ts',
      ''
    ].join('\0')

    expect(parseGitNumstatOutput(numstatZ, nameStatusZ)).toEqual([
      { path: 'src/main/auth/login.ts', additions: 14, deletions: 3, status: 'modified' },
      { path: 'src/old/removed.ts', additions: 0, deletions: 42, status: 'deleted' },
      { path: 'assets/logo.png', additions: 0, deletions: 0, status: 'added' },
      { path: 'src/new name.ts', additions: 5, deletions: 2, status: 'renamed' }
    ])
  })
})

describe('project-evidence-assembler persistence and path containment', () => {
  it('assembles, persists immutably under userData/evidence-bundles, and reads back cleanly', async () => {
    const { userDataDir, workspaceDir } = await createSandbox()
    const beforeShot = join(workspaceDir, 'screenshots', 'before.png')
    const afterShot = join(workspaceDir, 'screenshots', 'after.png')
    const logFile = join(userDataDir, AGENDA_ARTIFACTS_DIR_NAME, 'grp-1', 'plan-1', 'gate-1.log')
    await Promise.all([
      writeFile(beforeShot, 'before-bytes'),
      writeFile(afterShot, 'after-bytes'),
      writeFile(logFile, 'ok\n')
    ])

    const assembled = await assembleEvidenceBundle({
      bundleId: 'bundle-001',
      groupId: 'grp-1',
      planId: 'plan-1',
      generatedAt: 1_765_100_000_000,
      workspaceKind: 'git',
      workspacePath: workspaceDir,
      branch: 'task/evidence-bundle',
      commitSha: '425162b9c8e71a03f1234567890abcdef1234567',
      changedFiles: [
        {
          path: 'src/shared/bots/evidence-bundle.ts',
          additions: 120,
          deletions: 0,
          status: 'added'
        }
      ],
      gateMatrix: [
        {
          itemNumber: 1,
          gateLabel: 'pnpm tc:node',
          status: 'passed',
          exitCode: 0,
          durationMs: 1420,
          logArtifactPath: 'grp-1/plan-1/gate-1.log'
        }
      ],
      adversarialSummary: [
        {
          reviewerName: 'Codex Security',
          agent: 'codex',
          model: 'gpt-5-codex',
          lens: 'security-reliability',
          heterogeneous: true,
          verdict: 'approve',
          blockingCount: 0,
          warningCount: 0
        }
      ],
      visualProofs: [
        {
          label: 'Desktop light theme',
          viewport: '1440x900',
          beforePath: 'screenshots/before.png',
          afterPath: 'screenshots/after.png'
        }
      ],
      userDataDir
    })

    expect(assembled.relativePath).toBe('grp-1/bundle-001.json')
    expect(assembled.bundle.verdict).toBe('ready-to-accept')
    expect(assembled.bundle.visualProofs[0]!.afterPath).toBe(afterShot)
    expect(assembled.bundle.visualProofs[0]!.beforePath).toBe(beforeShot)

    const loaded = await readEvidenceBundle('grp-1', 'bundle-001', { userDataDir })
    expect(loaded).toEqual(assembled.bundle)

    const listed = await listEvidenceBundles('grp-1', { userDataDir })
    expect(listed).toEqual([assembled.bundle])

    // Mutating an existing bundleId with different payload must fail immutability check.
    await expect(
      assembleEvidenceBundle({
        bundleId: 'bundle-001',
        groupId: 'grp-1',
        generatedAt: 1_765_100_000_001,
        workspaceKind: 'git',
        workspacePath: workspaceDir,
        changedFiles: [],
        gateMatrix: [
          { itemNumber: 1, gateLabel: 'pnpm tc:node', status: 'failed', durationMs: 10 }
        ],
        userDataDir
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_CONFLICT' })
  })

  it('blocks visual proof traversal, outside absolute paths, symlink escapes, and unsafe IDs', async () => {
    const { userDataDir, workspaceDir, outsideDir } = await createSandbox()
    const secretFile = join(outsideDir, 'secret.png')
    await writeFile(secretFile, 'secret')
    const escapingSymlink = join(workspaceDir, 'screenshots', 'symlink-escape.png')
    await symlink(secretFile, escapingSymlink)

    const baseInput = {
      groupId: 'grp-1',
      workspaceKind: 'folder' as const,
      workspacePath: workspaceDir,
      changedFiles: [],
      gateMatrix: [
        { itemNumber: 1, gateLabel: 'check', status: 'passed' as const, durationMs: 10 }
      ],
      userDataDir
    }

    await expect(
      assembleEvidenceBundle({
        ...baseInput,
        bundleId: 'escape-rel',
        visualProofs: [{ label: 'Rel escape', afterPath: '../../outside/secret.png' }]
      })
    ).rejects.toBeInstanceOf(OrcaDiagnosticError)

    await expect(
      assembleEvidenceBundle({
        ...baseInput,
        bundleId: 'escape-abs',
        visualProofs: [{ label: 'Abs escape', afterPath: secretFile }]
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })

    await expect(
      assembleEvidenceBundle({
        ...baseInput,
        bundleId: 'escape-symlink',
        visualProofs: [{ label: 'Symlink escape', afterPath: 'screenshots/symlink-escape.png' }]
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })

    await expect(
      assembleEvidenceBundle({
        ...baseInput,
        bundleId: 'escape-log',
        gateMatrix: [
          {
            itemNumber: 1,
            gateLabel: 'check',
            status: 'passed',
            durationMs: 10,
            logArtifactPath: '../../../etc/passwd'
          }
        ]
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })

    await expect(
      readEvidenceBundle('../other-group', 'bundle-1', { userDataDir })
    ).rejects.toMatchObject({
      code: 'E_WORKSPACE_BOUNDARY'
    })
    await expect(readEvidenceBundle('grp-1', '../bundle-1', { userDataDir })).rejects.toMatchObject(
      {
        code: 'E_WORKSPACE_BOUNDARY'
      }
    )
    expect(await readEvidenceBundle('grp-1', 'non-existent', { userDataDir })).toBeNull()
  })

  it('rejects blocked or tampered bundles during bots.groups.evidence.accept RPC', async () => {
    const { userDataDir, workspaceDir } = await createSandbox()
    const assembled = await assembleEvidenceBundle({
      bundleId: 'bundle-blocked',
      groupId: 'grp-1',
      workspaceKind: 'git',
      workspacePath: workspaceDir,
      commitSha: '1234567890abcdef',
      changedFiles: [],
      gateMatrix: [{ itemNumber: 1, gateLabel: 'pnpm tc:node', status: 'failed', durationMs: 25 }],
      userDataDir
    })

    // Simulate a tampered file whose stored verdict claims ready-to-accept despite a failed gate.
    const tampered = { ...assembled.bundle, verdict: 'ready-to-accept' as const }
    await writeFile(assembled.bundlePath, JSON.stringify(tampered), 'utf8')

    const methods = createBotsEvidenceRpcMethods({
      userDataDir,
      getGroup: () =>
        ({
          id: 'grp-1',
          taskWorkspace: {
            kind: 'git',
            workspaceId: 'wt-1',
            repoId: 'repo-1',
            hostId: 'local',
            path: workspaceDir,
            branch: 'task-grp-1',
            baseCommit: '0000000'
          }
        }) as never,
      acceptGitDelivery: async () => ({ mergedCommit: 'merged-sha' })
    })

    const fakeContext = {
      caller: { kind: 'desktop' },
      runtime: { bots: { assertEnabled: () => {} } }
    } as unknown as RpcContext

    const readMethod = methods.find((method) => method.name === 'bots.groups.evidence.read')!
    const acceptMethod = methods.find((method) => method.name === 'bots.groups.evidence.accept')!
    const exportMethod = methods.find(
      (method) => method.name === 'bots.groups.evidence.exportHtml'
    )!

    const readResult = await readMethod.handler(
      { groupId: 'grp-1', bundleId: 'bundle-blocked' } as never,
      fakeContext
    )
    expect((readResult as { bundle: { bundleId: string } }).bundle.bundleId).toBe('bundle-blocked')

    await expect(
      acceptMethod.handler({ groupId: 'grp-1', bundleId: 'bundle-blocked' } as never, fakeContext)
    ).rejects.toMatchObject({ code: 'E_GATE_FAILED' })

    const exported = (await exportMethod.handler(
      { groupId: 'grp-1', bundleId: 'bundle-blocked', format: 'html' } as never,
      fakeContext
    )) as { ok: true; path: string; bytesWritten: number }
    expect(exported.ok).toBe(true)
    expect(exported.bytesWritten).toBeGreaterThan(500)
  })
})
