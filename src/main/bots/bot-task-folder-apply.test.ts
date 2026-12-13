import { chmod, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { applyTaskFolderChange } from './bot-task-folder-apply'
import { compareTaskFolder, copyTaskFolder, taskApplyRevision } from './bot-task-folder-copy'

const SIDECAR_RELEASE_BIN = resolve(
  __dirname,
  '../../../native/orca-sidecar/target/release',
  process.platform === 'win32' ? 'orca-sidecar.exe' : 'orca-sidecar'
)

it('applies reviewed v2 BLAKE3 changes from Rust sidecar, rejects source conflicts, preserves exact mtimeNs, and handles add/delete', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-delivery-v2-'))
  try {
    const source = join(root, 'project')
    const task = join(root, 'task')
    await mkdir(source)
    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    await writeFile(join(source, 'keep.txt'), 'untouched')

    const copy = await copyTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    const rawBefore = await readFile(join(task, 'baseline.json'), 'utf8')
    const keepMtimeBefore = /"keep\.txt":\{[^}]*"mtimeNs":(-?\d+)/.exec(rawBefore)?.[1]
    expect(keepMtimeBefore).toBeTruthy()

    await writeFile(join(copy, 'image'), Buffer.from([0, 3, 4]))
    const [change] = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    const revision = change.applyRevision
    if (!revision) {
      throw new Error('Expected a reviewable v2 file change')
    }

    // Refuse apply when source was edited externally.
    await writeFile(join(source, 'image'), 'other edit')
    await expect(applyTaskFolderChange(source, task, 'image', revision)).rejects.toThrow('review')
    expect(await readFile(join(source, 'image'), 'utf8')).toBe('other edit')

    // Restore original source bytes, apply, and permit idempotent retry.
    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    await applyTaskFolderChange(source, task, 'image', revision)
    await applyTaskFolderChange(source, task, 'image', revision)
    expect([...(await readFile(join(source, 'image')))]).toEqual([0, 3, 4])
    expect(await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([])

    // Baseline stays v2 and keeps untouched entry's exact nanosecond timestamp intact.
    const rawAfter = await readFile(join(task, 'baseline.json'), 'utf8')
    expect(JSON.parse(rawAfter)).toMatchObject({ schemaVersion: 2, hashAlgorithm: 'blake3' })
    const keepMtimeAfter = /"keep\.txt":\{[^}]*"mtimeNs":(-?\d+)/.exec(rawAfter)?.[1]
    expect(keepMtimeAfter).toBe(keepMtimeBefore)

    // Add a new nested directory and file, apply both, and confirm clean Rust diff.
    await mkdir(join(copy, 'nested'))
    await writeFile(join(copy, 'nested', 'note.txt'), 'created in task')
    const addedChanges = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    expect(addedChanges.map((entry) => [entry.path, entry.kind])).toEqual([
      ['nested', 'added'],
      ['nested/note.txt', 'added']
    ])
    for (const added of addedChanges) {
      if (!added.applyRevision) {
        throw new Error(`Missing applyRevision for ${added.path}`)
      }
      await applyTaskFolderChange(source, task, added.path, added.applyRevision)
    }
    expect(await readFile(join(source, 'nested', 'note.txt'), 'utf8')).toBe('created in task')
    expect(await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([])

    // Delete file and directory, confirming BLAKE3 deletion revision matches Rust sidecar diff.
    await rm(join(copy, 'image'))
    const [deletedImage] = await compareTaskFolder(source, task, {
      sidecarBin: SIDECAR_RELEASE_BIN
    })
    const deletedImageRev = deletedImage.applyRevision
    expect(deletedImageRev).toBe(taskApplyRevision('image', undefined, 'blake3'))
    if (!deletedImageRev) {
      throw new Error('Expected applyRevision for deleted image')
    }
    await applyTaskFolderChange(source, task, 'image', deletedImageRev)
    await expect(readFile(join(source, 'image'))).rejects.toMatchObject({ code: 'ENOENT' })

    await rm(join(copy, 'nested'), { recursive: true })
    const deletedNested = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    // Delete child file before parent directory.
    for (const entry of deletedNested.toReversed()) {
      if (!entry.applyRevision) {
        throw new Error(`Expected applyRevision for deleted ${entry.path}`)
      }
      await applyTaskFolderChange(source, task, entry.path, entry.applyRevision)
    }
    await expect(stat(join(source, 'nested'))).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects a replaced parent directory before writing outside the source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-linked-parent-'))
  try {
    const source = join(root, 'project')
    const task = join(root, 'task')
    const outside = join(root, 'outside')
    await mkdir(join(source, 'docs'), { recursive: true })
    await mkdir(outside)
    const copy = await copyTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    await writeFile(join(copy, 'docs', 'deliver'), 'proposed')
    const [entry] = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    if (!entry.applyRevision) {
      throw new Error('Missing review')
    }
    await rm(join(source, 'docs'), { recursive: true })
    await symlink(outside, join(source, 'docs'), process.platform === 'win32' ? 'junction' : 'dir')
    await expect(
      applyTaskFolderChange(source, task, 'docs/deliver', entry.applyRevision)
    ).rejects.toThrow('Linked parent')
    await expect(readFile(join(outside, 'deliver'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it.skipIf(process.platform === 'win32')(
  'applies executable permission changes cleanly on v2 BLAKE3 baselines',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-task-chmod-v2-'))
    try {
      const source = join(root, 'project')
      const task = join(root, 'task')
      await mkdir(source)
      await writeFile(join(source, 'run.sh'), '#!/bin/sh\necho ok\n', { mode: 0o644 })
      const copy = await copyTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
      await chmod(join(copy, 'run.sh'), 0o755)
      const [change] = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
      expect(change).toMatchObject({ path: 'run.sh', kind: 'modified', conflict: false })
      if (!change.applyRevision) {
        throw new Error('Expected applyRevision for chmod change')
      }
      await applyTaskFolderChange(source, task, 'run.sh', change.applyRevision)
      expect((await stat(join(source, 'run.sh'))).mode & 0o111).toBe(0o111)
      expect(await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }
)

it('preserves full apply, conflict detection, and deletion compatibility for legacy v1 SHA-256 baselines', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-delivery-v1-'))
  try {
    const source = join(root, 'project')
    const task = join(root, 'task')
    await mkdir(source)
    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    const copy = await copyTaskFolder(source, task, { sidecarBin: null })
    expect(Array.isArray(JSON.parse(await readFile(join(task, 'baseline.json'), 'utf8')))).toBe(
      true
    )

    await writeFile(join(copy, 'image'), Buffer.from([0, 3, 4]))
    const [change] = await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })
    const revision = change.applyRevision
    if (!revision) {
      throw new Error('Expected a reviewable v1 file')
    }

    await writeFile(join(source, 'image'), 'other edit')
    await expect(applyTaskFolderChange(source, task, 'image', revision)).rejects.toThrow('review')
    expect(await readFile(join(source, 'image'), 'utf8')).toBe('other edit')

    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    await applyTaskFolderChange(source, task, 'image', revision)
    await applyTaskFolderChange(source, task, 'image', revision)
    expect([...(await readFile(join(source, 'image')))]).toEqual([0, 3, 4])
    expect(Array.isArray(JSON.parse(await readFile(join(task, 'baseline.json'), 'utf8')))).toBe(
      true
    )
    expect(await compareTaskFolder(source, task, { sidecarBin: SIDECAR_RELEASE_BIN })).toEqual([])

    await rm(join(copy, 'image'))
    await applyTaskFolderChange(source, task, 'image', taskApplyRevision('image', undefined))
    await expect(readFile(join(source, 'image'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
