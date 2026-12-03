import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { copyTaskFolder, compareTaskFolder, taskApplyRevision } from './bot-task-folder-copy'
import { applyTaskFolderChange } from './bot-task-folder-apply'

it('publishes only the reviewed bytes, refuses newer source edits, and permits a retried delivery', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-delivery-'))
  try {
    const source = join(root, 'project'),
      task = join(root, 'task')
    await mkdir(source)
    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    const copy = await copyTaskFolder(source, task)
    await writeFile(join(copy, 'image'), Buffer.from([0, 3, 4]))
    const [change] = await compareTaskFolder(source, task)
    const revision = change.applyRevision
    if (!revision) {
      throw new Error('Expected a reviewable file')
    }
    await writeFile(join(source, 'image'), 'other edit')
    await expect(applyTaskFolderChange(source, task, 'image', revision)).rejects.toThrow('review')
    expect(await readFile(join(source, 'image'), 'utf8')).toBe('other edit')
    await writeFile(join(source, 'image'), Buffer.from([0, 1, 2]))
    await applyTaskFolderChange(source, task, 'image', revision)
    await applyTaskFolderChange(source, task, 'image', revision)
    expect([...(await readFile(join(source, 'image')))]).toEqual([0, 3, 4])
    expect(await compareTaskFolder(source, task)).toEqual([])
    await rm(join(copy, 'image'))
    await applyTaskFolderChange(source, task, 'image', taskApplyRevision('image', undefined))
    await expect(readFile(join(source, 'image'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rejects a replaced parent directory before writing outside the source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-linked-parent-'))
  try {
    const source = join(root, 'project'),
      task = join(root, 'task'),
      outside = join(root, 'outside')
    await mkdir(join(source, 'docs'), { recursive: true })
    await mkdir(outside)
    const copy = await copyTaskFolder(source, task)
    await writeFile(join(copy, 'docs', 'deliver'), 'proposed')
    const [entry] = await compareTaskFolder(source, task)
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
