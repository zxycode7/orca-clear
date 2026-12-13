import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, describe, expect, it } from 'vitest'
import { computeGateCommandApprovalHash } from '../../../shared/bots/team-pack-schema'
import { runTeamPackEval } from './team-eval-runner'
import { exportTeamPackToDirectory } from './team-pack-exporter'

const tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

async function seedProjectWithPack(projectDir: string, asGitRepo: boolean): Promise<string> {
  await writeFile(join(projectDir, 'output.txt'), 'initial\n', 'utf8')
  const packDir = join(projectDir, '.orca-team')
  await exportTeamPackToDirectory(
    {
      id: 'eval-squad',
      name: 'Eval Squad',
      version: '1.0.0',
      leadRole: 'implementer',
      roles: [
        {
          id: 'implementer',
          readOnly: false,
          preferredCapabilities: ['coding'],
          soulMarkdown: '# Implementer\n\nUpdate files to satisfy deterministic gates.\n'
        }
      ],
      evals: [
        {
          id: 'marker-check',
          title: 'Write expected marker value',
          prompt: 'Write "READY" into output.txt',
          maxTurns: 6,
          maxDurationMs: 60_000,
          gates: [
            {
              id: 'check-content',
              kind: 'command',
              label: 'Verify output.txt equals READY',
              command:
                "node -e \"const fs = require('node:fs'); process.exit(fs.readFileSync('output.txt', 'utf8').trim() === 'READY' ? 0 : 1)\"",
              timeoutMs: 30_000,
              required: true
            }
          ]
        },
        {
          id: 'second-case',
          title: 'Second case',
          prompt: 'Verify README exists',
          maxTurns: 4,
          maxDurationMs: 60_000,
          gates: [
            {
              id: 'readme-exists',
              kind: 'file-exists',
              label: 'output.txt exists',
              targetPath: 'output.txt',
              timeoutMs: 30_000,
              required: true
            }
          ]
        }
      ]
    },
    packDir
  )

  if (asGitRepo) {
    const git = (args: string[]) =>
      runProcess({
        program: 'git',
        args,
        cwd: projectDir,
        timeoutMs: 15_000,
        terminationBarrier: true
      })
    await git(['init'])
    await git(['config', 'user.name', 'Orca Eval Test'])
    await git(['config', 'user.email', 'eval@local'])
    await git(['add', '.'])
    await git(['commit', '-m', 'initial'])
  }
  return packDir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('team-eval-runner', () => {
  it('enforces explicit --case or maxCases budget limit and maxRuns cap', async () => {
    const projectDir = await createTempDir('orca-eval-budget-')
    const packDir = await seedProjectWithPack(projectDir, false)

    await expect(
      runTeamPackEval({
        packPath: packDir,
        projectDir
      })
    ).rejects.toMatchObject({ code: 'E_BUDGET_EXCEEDED' })

    await expect(
      runTeamPackEval({
        packPath: packDir,
        projectDir,
        maxCases: 2,
        maxRuns: 1
      })
    ).rejects.toMatchObject({ code: 'E_BUDGET_EXCEEDED' })
  })

  it('runs stateless matrix comparisons in isolated git worktrees, reports metrics, and cleans up temp workspaces', async () => {
    const projectDir = await createTempDir('orca-eval-git-')
    const packDir = await seedProjectWithPack(projectDir, true)
    const seenWorkspaces: string[] = []

    const report = await runTeamPackEval({
      packPath: packDir,
      projectDir,
      caseIds: ['marker-check'],
      maxAutoRepairRounds: 1,
      matrix: {
        variants: [
          {
            id: 'fast-first-pass',
            label: 'Claude + Codex',
            roleBindings: { implementer: 'claude' }
          },
          { id: 'needs-repair', label: 'Codex + Gemini', roleBindings: { implementer: 'codex' } }
        ]
      },
      executor: async ({ workspacePath, variant, round }) => {
        seenWorkspaces.push(workspacePath)
        if (variant.id === 'fast-first-pass') {
          await writeFile(join(workspacePath, 'output.txt'), 'READY\n', 'utf8')
          return { turnsUsed: 1, adversarialBlockers: 0 }
        }
        if (round === 0) {
          await writeFile(join(workspacePath, 'output.txt'), 'BROKEN\n', 'utf8')
          return { turnsUsed: 1, adversarialBlockers: 2 }
        }
        await writeFile(join(workspacePath, 'output.txt'), 'READY\n', 'utf8')
        return { turnsUsed: 2, adversarialBlockers: 0 }
      }
    })

    expect(report.packId).toBe('eval-squad')
    expect(report.variants).toHaveLength(2)

    const fast = report.variants[0]
    expect(fast.metrics.firstPassRate).toBe(1)
    expect(fast.metrics.gateFailures).toBe(0)
    expect(fast.metrics.autoRepairs).toBe(0)
    expect(fast.metrics.adversarialBlockers).toBe(0)
    expect(fast.metrics.totalTurns).toBe(1)

    const repair = report.variants[1]
    expect(repair.metrics.passedCases).toBe(1)
    expect(repair.metrics.firstPassRate).toBe(0)
    expect(repair.metrics.gateFailures).toBe(1)
    expect(repair.metrics.autoRepairs).toBe(1)
    expect(repair.metrics.adversarialBlockers).toBe(2)
    expect(repair.metrics.totalTurns).toBe(3)

    expect(report.summary.firstPassRate).toBe(0.5)
    expect(report.summary.gateFailures).toBe(1)
    expect(report.summary.autoRepairs).toBe(1)
    expect(report.summary.adversarialBlockers).toBe(2)
    expect(report.summary.totalTurns).toBe(4)
    expect(report.summary.durationMs).toBeGreaterThanOrEqual(0)

    // Main project directory was never mutated.
    expect((await readFile(join(projectDir, 'output.txt'), 'utf8')).trim()).toBe('initial')

    // Every isolated temp workspace was cleaned up afterward.
    expect(seenWorkspaces.length).toBeGreaterThanOrEqual(2)
    for (const tempWorkspace of seenWorkspaces) {
      await expect(stat(tempWorkspace)).rejects.toThrow()
    }
  })

  it('requires explicit gate command approval when requireApprovedGates is enabled', async () => {
    const projectDir = await createTempDir('orca-eval-approval-')
    const packDir = await seedProjectWithPack(projectDir, false)
    const cmd =
      "node -e \"const fs = require('node:fs'); process.exit(fs.readFileSync('output.txt', 'utf8').trim() === 'READY' ? 0 : 1)\""

    await expect(
      runTeamPackEval({
        packPath: packDir,
        projectDir,
        caseIds: ['marker-check'],
        requireApprovedGates: true
      })
    ).rejects.toMatchObject({ code: 'E_GATE_APPROVAL_STALE' })

    const approvedReport = await runTeamPackEval({
      packPath: packDir,
      projectDir,
      caseIds: ['marker-check'],
      requireApprovedGates: true,
      approvedGateCommandHashes: {
        'marker-check:check-content': computeGateCommandApprovalHash(cmd)
      },
      executor: async ({ workspacePath }) => {
        await writeFile(join(workspacePath, 'output.txt'), 'READY\n', 'utf8')
        return { turnsUsed: 1 }
      }
    })
    expect(approvedReport.summary.passedCases).toBe(1)
  })
})
