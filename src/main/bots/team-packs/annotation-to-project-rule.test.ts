import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import { afterEach, describe, expect, it } from 'vitest'
import { TeamPackEvalCaseSchema } from '../../../shared/bots/team-pack-schema'
import {
  applyConfirmedAnnotationPromotion,
  planAnnotationPromotion
} from './annotation-to-project-rule'

const tempDirs: string[] = []

async function createTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('annotation-to-project-rule', () => {
  it('never writes to Bot memory paths or paths outside allowed project-owned files', async () => {
    const projectRoot = await createTempDir('orca-promote-guard-')
    const annotation = {
      id: 'ann-1',
      filePath: 'src/export/csv.ts',
      line: 42,
      comment: 'Always quote CSV cells containing commas or double quotes.'
    }

    for (const forbiddenTarget of [
      'MEMORY.md',
      'memory/notes.md',
      'docs/MEMORY.md',
      '../AGENTS.md',
      'src/app.ts'
    ]) {
      await expect(
        planAnnotationPromotion({
          projectRoot,
          annotations: [annotation],
          target: { kind: 'project-rule', relativePath: forbiddenTarget }
        })
      ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })
    }

    const outsideDir = await createTempDir('orca-promote-outside-')
    const outsideFile = join(outsideDir, 'outside.md')
    await writeFile(outsideFile, '# Outside\n', 'utf8')
    await mkdir(join(projectRoot, 'docs'), { recursive: true })
    await symlink(outsideFile, join(projectRoot, 'docs', 'escaped.md'))

    await expect(
      planAnnotationPromotion({
        projectRoot,
        annotations: [annotation],
        target: { kind: 'project-rule', relativePath: 'docs/escaped.md' }
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })
  })

  it('produces a reviewable unified diff for AGENTS.md, requires confirmation, and detects conflicts', async () => {
    const projectRoot = await createTempDir('orca-promote-agents-')
    const agentsPath = join(projectRoot, 'AGENTS.md')
    await writeFile(
      agentsPath,
      '# Repo Rules\n\n## Project Review Rules\n\n- Keep files focused.\n',
      'utf8'
    )

    const plan = await planAnnotationPromotion({
      projectRoot,
      annotations: [
        {
          id: 'ann-csv',
          filePath: 'src/export/csv.ts',
          line: 18,
          title: 'RFC 4180 CSV Escaping',
          comment: 'Escape embedded quotes by doubling them.'
        }
      ],
      target: { kind: 'project-rule', relativePath: 'AGENTS.md' }
    })

    expect(plan.targetRelativePath).toBe('AGENTS.md')
    expect(plan.unifiedDiff).toContain(
      '+- **RFC 4180 CSV Escaping**: Escape embedded quotes by doubling them. (`src/export/csv.ts:18`)'
    )
    // Preview step never modifies disk.
    expect(await readFile(agentsPath, 'utf8')).not.toContain('RFC 4180 CSV Escaping')

    // Rejects unconfirmed writes and hash mismatches.
    await expect(
      applyConfirmedAnnotationPromotion({
        projectRoot,
        plan,
        confirmed: false,
        expectedProposedContentHash: plan.proposedContentHash
      })
    ).rejects.toMatchObject({ code: 'E_GATE_APPROVAL_STALE' })

    await expect(
      applyConfirmedAnnotationPromotion({
        projectRoot,
        plan,
        confirmed: true,
        expectedProposedContentHash:
          'sha256:0000000000000000000000000000000000000000000000000000000000000000'
      })
    ).rejects.toMatchObject({ code: 'E_GATE_APPROVAL_STALE' })

    // Confirmed write applies cleanly to AGENTS.md.
    const applied = await applyConfirmedAnnotationPromotion({
      projectRoot,
      plan,
      confirmed: true,
      expectedProposedContentHash: plan.proposedContentHash
    })
    expect(applied.ok).toBe(true)
    const updated = await readFile(agentsPath, 'utf8')
    expect(updated).toContain('RFC 4180 CSV Escaping')
    await expect(stat(join(projectRoot, 'MEMORY.md'))).rejects.toThrow()

    // Re-applying stale plan detects file changed on disk (E_WORKSPACE_CONFLICT).
    await expect(
      applyConfirmedAnnotationPromotion({
        projectRoot,
        plan,
        confirmed: true,
        expectedProposedContentHash: plan.proposedContentHash
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_CONFLICT' })
  })

  it('promotes human annotations into a valid .orca-team/evals/<case>.yaml file upon confirmation', async () => {
    const projectRoot = await createTempDir('orca-promote-eval-')
    const plan = await planAnnotationPromotion({
      projectRoot,
      annotations: [
        {
          id: 'ann-2',
          filePath: 'src/export/csv.ts',
          line: 10,
          comment: 'Handle commas inside CSV fields with RFC 4180 quotes.'
        }
      ],
      target: {
        kind: 'eval-case',
        caseId: 'csv-quote-regression',
        title: 'CSV quote regression check',
        gateCommand: 'pnpm test src/export/csv.test.ts'
      }
    })

    expect(plan.targetRelativePath).toBe('.orca-team/evals/csv-quote-regression.yaml')
    expect(plan.isNewFile).toBe(true)
    expect(plan.unifiedDiff).toContain('+id: csv-quote-regression')

    const applied = await applyConfirmedAnnotationPromotion({
      projectRoot,
      plan,
      confirmed: true,
      expectedProposedContentHash: plan.proposedContentHash
    })
    expect(applied.ok).toBe(true)

    const written = await readFile(
      join(projectRoot, '.orca-team', 'evals', 'csv-quote-regression.yaml'),
      'utf8'
    )
    const parsed = TeamPackEvalCaseSchema.parse(parseYaml(written))
    expect(parsed.id).toBe('csv-quote-regression')
    expect(parsed.gates[0]?.command).toBe('pnpm test src/export/csv.test.ts')
  })
})
