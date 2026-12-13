import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  TeamPackManifestSchema,
  TeamPackRoleSchema,
  computeGateCommandApprovalHash,
  isGateApprovalValid
} from '../../../shared/bots/team-pack-schema'
import { assertValidTeamPackDirectory, validateTeamPackDirectory } from './team-pack-validator'

const tempDirs: string[] = []

async function createTempPackDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'orca-team-validator-test-'))
  tempDirs.push(dir)
  return dir
}

async function seedValidPack(root: string): Promise<void> {
  await mkdir(join(root, 'roles'), { recursive: true })
  await mkdir(join(root, 'evals'), { recursive: true })
  await writeFile(
    join(root, 'team.yaml'),
    [
      'schemaVersion: 1',
      'id: hardcore-squad',
      'name: Hardcore Engineering Squad',
      'version: 1.0.0',
      'license: MIT',
      'leadRole: architect',
      'roles:',
      '  - id: architect',
      '    file: roles/architect.md',
      '    readOnly: true',
      '    preferredCapabilities: [reasoning]',
      '  - id: implementer',
      '    file: roles/implementer.md',
      '    readOnly: false',
      '    preferredCapabilities: [coding]',
      '  - id: reviewer',
      '    file: roles/reviewer.md',
      '    readOnly: true',
      '    preferredCapabilities: [reasoning]',
      '    preferDifferentProviderFrom: implementer',
      '    adversarialLens: architecture-correctness',
      'gatePresetsFile: gates.yaml',
      'evalsDir: evals',
      ''
    ].join('\n'),
    'utf8'
  )
  await writeFile(
    join(root, 'roles', 'architect.md'),
    '# Architect\n\nStateless planning lead. Reads project files on demand.\n',
    'utf8'
  )
  await writeFile(
    join(root, 'roles', 'implementer.md'),
    '# Implementer\n\nImplements changes cleanly and reports real command output.\n',
    'utf8'
  )
  await writeFile(
    join(root, 'roles', 'reviewer.md'),
    '# Reviewer\n\nIndependent read-only adversarial reviewer.\n',
    'utf8'
  )
  await writeFile(
    join(root, 'gates.yaml'),
    [
      'schemaVersion: 1',
      'gates:',
      '  - id: typecheck',
      '    kind: command',
      '    label: Typecheck project',
      '    command: "pnpm tc:node"',
      '    required: true',
      '    appliesToRoles: [implementer]',
      ''
    ].join('\n'),
    'utf8'
  )
  await writeFile(
    join(root, 'evals', 'csv-escape.yaml'),
    [
      'id: csv-escape',
      'title: RFC 4180 CSV escaping',
      'prompt: Add RFC 4180 quoting without breaking existing callers.',
      'gates:',
      '  - kind: command',
      '    label: Unit tests',
      '    command: "node -e \\"process.exit(0)\\""',
      '    required: true',
      ''
    ].join('\n'),
    'utf8'
  )
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('team-pack-schema & team-pack-validator', () => {
  it('validates a clean .orca-team directory and enforces exact gate approval hashes', async () => {
    const dir = await createTempPackDir()
    await seedValidPack(dir)

    const result = await assertValidTeamPackDirectory(dir)
    expect(result.manifest.id).toBe('hardcore-squad')
    expect(result.roles).toHaveLength(3)
    expect(result.gates).toHaveLength(1)
    expect(result.evals).toHaveLength(1)

    const hash = computeGateCommandApprovalHash('pnpm tc:node')
    expect(hash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(isGateApprovalValid(hash, 'pnpm tc:node')).toBe(true)
    expect(isGateApprovalValid(hash, 'pnpm tc:node ')).toBe(false)
    expect(isGateApprovalValid(hash, 'pnpm tc:nodf')).toBe(false)
  })

  it('rejects forbidden memory keys in strict Zod schemas', () => {
    const manifestWithMemory = TeamPackManifestSchema.safeParse({
      schemaVersion: 1,
      id: 'bad-pack',
      name: 'Bad Pack',
      version: '1.0.0',
      leadRole: 'lead',
      roles: [{ id: 'lead', file: 'roles/lead.md' }],
      memory: 'MEMORY.md'
    })
    expect(manifestWithMemory.success).toBe(false)

    const roleWithLongTermMemory = TeamPackRoleSchema.safeParse({
      id: 'lead',
      file: 'roles/lead.md',
      longTermMemory: true
    })
    expect(roleWithLongTermMemory.success).toBe(false)

    const roleWithMemoryFile = TeamPackRoleSchema.safeParse({
      id: 'lead',
      file: 'roles/lead.md',
      memoryFile: 'memory/notes.md'
    })
    expect(roleWithMemoryFile.success).toBe(false)
  })

  it('rejects MEMORY.md files and memory/ directories inside a team pack', async () => {
    const dir = await createTempPackDir()
    await seedValidPack(dir)
    await writeFile(join(dir, 'MEMORY.md'), '# Hidden bot memory\n', 'utf8')
    await mkdir(join(dir, 'memory'), { recursive: true })
    await writeFile(join(dir, 'memory', 'project.md'), 'secret state\n', 'utf8')

    const result = await validateTeamPackDirectory(dir)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.file === 'MEMORY.md')).toBe(true)
      expect(result.issues.some((issue) => issue.file.startsWith('memory'))).toBe(true)
    }
  })

  it('rejects path traversal (../), absolute paths, and escaping symlinks', async () => {
    const dir = await createTempPackDir()
    await seedValidPack(dir)
    await writeFile(
      join(dir, 'team.yaml'),
      [
        'schemaVersion: 1',
        'id: escape-pack',
        'name: Escape Pack',
        'version: 1.0.0',
        'leadRole: lead',
        'roles:',
        '  - id: lead',
        '    file: ../outside.md',
        ''
      ].join('\n'),
      'utf8'
    )

    const traversal = await validateTeamPackDirectory(dir)
    expect(traversal.ok).toBe(false)
    if (!traversal.ok) {
      expect(traversal.primaryError.code).toBe('E_WORKSPACE_BOUNDARY')
    }

    const symlinkDir = await createTempPackDir()
    await seedValidPack(symlinkDir)
    const outsideDir = await createTempPackDir()
    const outsideFile = join(outsideDir, 'stolen.md')
    await writeFile(outsideFile, '# Outside file\n', 'utf8')
    await symlink(outsideFile, join(symlinkDir, 'roles', 'escaped.md'))

    const symlinkResult = await validateTeamPackDirectory(symlinkDir)
    expect(symlinkResult.ok).toBe(false)
    if (!symlinkResult.ok) {
      expect(symlinkResult.primaryError.code).toBe('E_WORKSPACE_BOUNDARY')
      expect(symlinkResult.primaryError.message).toContain('outside the team pack boundary')
    }
  })

  it('rejects leaked API keys and personal host absolute paths in role files', async () => {
    const dir = await createTempPackDir()
    await seedValidPack(dir)
    await writeFile(
      join(dir, 'roles', 'implementer.md'),
      [
        '# Implementer',
        'ANTHROPIC_API_KEY=sk-ant-api03-secretvalue1234567890',
        'Local workspace: /Users/alice/projects/private-app',
        'Windows path: C:\\Users\\bob\\Desktop\\keys.txt',
        ''
      ].join('\n'),
      'utf8'
    )

    const result = await validateTeamPackDirectory(dir)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.issues.some((issue) => issue.message.includes('secret'))).toBe(true)
      expect(result.issues.some((issue) => issue.code === 'E_WORKSPACE_BOUNDARY')).toBe(true)
    }
  })

  it('rejects cyclic preferDifferentProviderFrom references with E_AGENDA_CYCLE', async () => {
    const dir = await createTempPackDir()
    await seedValidPack(dir)
    await writeFile(
      join(dir, 'team.yaml'),
      [
        'schemaVersion: 1',
        'id: cyclic-pack',
        'name: Cyclic Pack',
        'version: 1.0.0',
        'leadRole: architect',
        'roles:',
        '  - id: architect',
        '    file: roles/architect.md',
        '    preferDifferentProviderFrom: reviewer',
        '  - id: reviewer',
        '    file: roles/reviewer.md',
        '    preferDifferentProviderFrom: architect',
        ''
      ].join('\n'),
      'utf8'
    )

    const result = await validateTeamPackDirectory(dir)
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.primaryError.code).toBe('E_AGENDA_CYCLE')
      expect(result.issues.some((issue) => issue.code === 'E_AGENDA_CYCLE')).toBe(true)
    }
  })
})
