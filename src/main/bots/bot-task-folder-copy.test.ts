import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import { copyPath } from '../../shared/copy-path'
import {
  compareTaskFolder,
  copyTaskFolder,
  readTaskFolderBaseline,
  resolveSnapshotSidecarBinary,
  taskApplyRevision,
  taskEntrySignature
} from './bot-task-folder-copy'

vi.mock(import('../../shared/copy-path'), async (original) => {
  const mod = await original()
  return { ...mod, copyPath: vi.fn(mod.copyPath) }
})

const SIDECAR_RELEASE_BIN = resolve(
  __dirname,
  '../../../native/orca-sidecar/target/release',
  process.platform === 'win32' ? 'orca-sidecar.exe' : 'orca-sidecar'
)

it('uses the Rust sidecar for v2 BLAKE3 snapshots, keeps edits private, and flags concurrent source conflicts', async () => {
  expect(await resolveSnapshotSidecarBinary(SIDECAR_RELEASE_BIN)).toBe(SIDECAR_RELEASE_BIN)
  const root = await mkdtemp(join(tmpdir(), 'orca-task-sidecar-'))
  try {
    const project = join(root, 'project')
    await mkdir(join(project, 'drafts'), { recursive: true })
    await writeFile(join(project, 'plan.md'), 'base')
    await writeFile(join(project, 'notes.md'), 'unchanged')

    const first = join(root, 'first')
    const firstFiles = await copyTaskFolder(project, first, { sidecarBin: SIDECAR_RELEASE_BIN })
    const otherFiles = await copyTaskFolder(project, join(root, 'second'), {
      sidecarBin: SIDECAR_RELEASE_BIN
    })

    const rawBaseline: unknown = JSON.parse(await readFile(join(first, 'baseline.json'), 'utf8'))
    expect(rawBaseline).toMatchObject({ schemaVersion: 2, hashAlgorithm: 'blake3' })
    const baselineMap = await readTaskFolderBaseline(first)
    expect(baselineMap.get('plan.md')).toBe(
      await taskEntrySignature(join(firstFiles, 'plan.md'), 'blake3')
    )
    expect(baselineMap.get('drafts')).toBe('directory')

    await writeFile(join(firstFiles, 'plan.md'), 'group edit')
    await writeFile(join(firstFiles, 'added.md'), 'brand new')
    await rm(join(firstFiles, 'drafts'), { recursive: true })
    expect(await readFile(join(project, 'plan.md'), 'utf8')).toBe('base')
    expect(await readFile(join(otherFiles, 'plan.md'), 'utf8')).toBe('base')

    await writeFile(join(project, 'plan.md'), 'user edit')
    await writeFile(join(project, 'drafts', 'keep.md'), 'added after snapshot')
    const addedSig = await taskEntrySignature(join(firstFiles, 'added.md'), 'blake3')
    expect(await compareTaskFolder(project, first, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([
      {
        path: 'added.md',
        kind: 'added',
        conflict: false,
        applyRevision: taskApplyRevision('added.md', addedSig, 'blake3')
      },
      { path: 'drafts', kind: 'deleted', conflict: true },
      { path: 'plan.md', kind: 'modified', conflict: true }
    ])
    expect(await readFile(join(project, 'drafts', 'keep.md'), 'utf8')).toBe('added after snapshot')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('applies .orcaignore and default cache exclusions identically in Rust sidecar and Node v2 fallback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-ignore-'))
  try {
    const project = join(root, 'project')
    await mkdir(join(project, '.git'), { recursive: true })
    await mkdir(join(project, 'node_modules', 'pkg'), { recursive: true })
    await mkdir(join(project, 'dist'), { recursive: true })
    await mkdir(join(project, 'logs'), { recursive: true })
    await mkdir(join(project, 'assets', 'raw'), { recursive: true })
    await mkdir(join(project, 'src'), { recursive: true })
    await writeFile(join(project, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    await writeFile(join(project, 'node_modules', 'pkg', 'index.js'), 'cached')
    await writeFile(join(project, 'dist', 'bundle.js'), 'bundle v1')
    await writeFile(join(project, 'logs', 'app.log'), 'noisy')
    await writeFile(join(project, 'logs', 'keep.log'), 'important v1')
    await writeFile(join(project, 'assets', 'raw', 'photo.bin'), 'raw bytes')
    await writeFile(join(project, 'src', 'app.ts'), 'export const v = 1\n')
    await writeFile(
      join(project, '.orcaignore'),
      [
        '# Ignore logs except keep.log, re-include dist, never re-include .git',
        '*.log',
        '!keep.log',
        '!dist/',
        'assets/raw/',
        '!.git'
      ].join('\n')
    )

    const task = join(root, 'task')
    const files = await copyTaskFolder(project, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    await expect(stat(join(files, '.git'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(files, 'node_modules'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(files, 'logs', 'app.log'))).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(stat(join(files, 'assets', 'raw'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await readFile(join(files, 'dist', 'bundle.js'), 'utf8')).toBe('bundle v1')
    expect(await readFile(join(files, 'logs', 'keep.log'), 'utf8')).toBe('important v1')

    // Mutate ignored files in source and copy — neither engine should report them.
    await writeFile(join(project, 'node_modules', 'pkg', 'index.js'), 'changed cache')
    await writeFile(join(files, 'logs', 'debug.log'), 'ignored copy log')
    await writeFile(join(project, 'assets', 'raw', 'extra.bin'), 'ignored source raw')
    // Mutate tracked files in copy.
    await writeFile(join(files, 'dist', 'bundle.js'), 'bundle v2')
    await writeFile(join(files, 'logs', 'keep.log'), 'important v2')
    await writeFile(join(files, 'src', 'app.ts'), 'export const v = 2\n')

    const sidecarDiff = await compareTaskFolder(project, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    const nodeFallbackDiff = await compareTaskFolder(project, task, { sidecarBin: null })
    expect(sidecarDiff.map((row) => row.path)).toEqual([
      'dist/bundle.js',
      'logs/keep.log',
      'src/app.ts'
    ])
    expect(nodeFallbackDiff).toEqual(sidecarDiff)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects escaping symlinks in the Rust sidecar and removes the incomplete task directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-symlink-'))
  try {
    const project = join(root, 'project')
    const outside = join(root, 'outside')
    const destination = join(root, 'task')
    await mkdir(project)
    await mkdir(outside)
    await writeFile(join(outside, 'secret.txt'), 'private')
    await writeFile(join(project, 'keep.txt'), 'safe')
    await symlink(join('..', 'outside', 'secret.txt'), join(project, 'escape'))

    await expect(
      copyTaskFolder(project, destination, { sidecarBin: SIDECAR_RELEASE_BIN })
    ).rejects.toThrow(/Link cannot be isolated in a task folder/)
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })

    await rm(join(project, 'escape'))
    await symlink('keep.txt', join(project, 'internal-link'))
    const copied = await copyTaskFolder(project, destination, { sidecarBin: SIDECAR_RELEASE_BIN })
    expect(await readFile(join(copied, 'internal-link'), 'utf8')).toBe('safe')
    await rm(join(copied, 'internal-link'))
    await symlink('other.txt', join(copied, 'internal-link'))
    expect(
      await compareTaskFolder(project, destination, { sidecarBin: SIDECAR_RELEASE_BIN })
    ).toEqual([{ path: 'internal-link', kind: 'modified', conflict: false }])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('discards an incomplete Node fallback copy after ENOSPC and retries cleanly without writing into the project', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-copy-'))
  try {
    const project = join(root, 'project')
    const destination = join(root, 'task')
    await mkdir(project)
    await writeFile(join(project, 'keep'), 'original')
    vi.mocked(copyPath).mockImplementationOnce(async (_from, to) => {
      await mkdir(to)
      await writeFile(join(String(to), 'interrupted'), 'partial')
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    })
    await expect(copyTaskFolder(project, destination, { sidecarBin: null })).rejects.toMatchObject({
      code: 'ENOSPC'
    })
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })
    const path = await copyTaskFolder(project, destination, { sidecarBin: null })
    expect(await readFile(join(path, 'keep'), 'utf8')).toBe('original')
    await expect(stat(join(project, 'interrupted'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('falls back transparently when ORCA_SIDECAR_BIN is absent and reads legacy v1 baselines even when the new sidecar is available', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-v1-compat-'))
  const previousEnv = process.env.ORCA_SIDECAR_BIN
  try {
    const project = join(root, 'project')
    const task = join(root, 'task')
    await mkdir(join(project, 'drafts'), { recursive: true })
    await writeFile(join(project, 'plan.md'), 'v1 base')

    process.env.ORCA_SIDECAR_BIN = join(root, 'missing-orca-sidecar')
    const files = await copyTaskFolder(project, task)
    const rawBaseline: unknown = JSON.parse(await readFile(join(task, 'baseline.json'), 'utf8'))
    expect(Array.isArray(rawBaseline)).toBe(true)
    const baseline = await readTaskFolderBaseline(task)
    expect(baseline.get('plan.md')).toBe(await taskEntrySignature(join(files, 'plan.md'), 'sha256'))

    await writeFile(join(files, 'plan.md'), 'v1 group edit')
    await rm(join(files, 'drafts'), { recursive: true })
    await writeFile(join(project, 'drafts', 'keep.md'), 'concurrent addition')

    // Even with the new Rust sidecar explicitly passed, a v1 baseline must diff cleanly via Node SHA-256.
    const editedSig = await taskEntrySignature(join(files, 'plan.md'), 'sha256')
    expect(await compareTaskFolder(project, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([
      { path: 'drafts', kind: 'deleted', conflict: true },
      {
        path: 'plan.md',
        kind: 'modified',
        conflict: false,
        applyRevision: taskApplyRevision('plan.md', editedSig, 'sha256')
      }
    ])
  } finally {
    if (previousEnv === undefined) {
      delete process.env.ORCA_SIDECAR_BIN
    } else {
      process.env.ORCA_SIDECAR_BIN = previousEnv
    }
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')(
  'falls back transparently when an older sidecar binary reports unsupported snapshot subcommand',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-task-old-sidecar-'))
    try {
      const project = join(root, 'project')
      const task = join(root, 'task')
      const legacySidecar = join(root, 'orca-sidecar-legacy')
      await mkdir(project)
      await writeFile(join(project, 'doc.txt'), 'hello legacy')
      await writeFile(
        legacySidecar,
        '#!/bin/sh\necho "[orca-sidecar] unknown subcommand: $1" >&2\nexit 1\n'
      )
      await chmod(legacySidecar, 0o755)

      const files = await copyTaskFolder(project, task, { sidecarBin: legacySidecar })
      const rawBaseline: unknown = JSON.parse(await readFile(join(task, 'baseline.json'), 'utf8'))
      expect(Array.isArray(rawBaseline)).toBe(true)

      await writeFile(join(files, 'doc.txt'), 'updated legacy')
      const afterSig = await taskEntrySignature(join(files, 'doc.txt'), 'sha256')
      expect(await compareTaskFolder(project, task, { sidecarBin: legacySidecar })).toEqual([
        {
          path: 'doc.txt',
          kind: 'modified',
          conflict: false,
          applyRevision: taskApplyRevision('doc.txt', afterSig, 'sha256')
        }
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)
