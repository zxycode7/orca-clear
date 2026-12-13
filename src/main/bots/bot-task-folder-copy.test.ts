import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { copyPath } from '../../shared/copy-path'
import { copyTaskFolder, compareTaskFolder } from './bot-task-folder-copy'

vi.mock(import('../../shared/copy-path'), async (original) => {
  const mod = await original()
  return { ...mod, copyPath: vi.fn(mod.copyPath) }
})

it('discards an incomplete copy after ENOSPC and can retry without writing into the project', async () => {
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
    await expect(copyTaskFolder(project, destination)).rejects.toMatchObject({ code: 'ENOSPC' })
    await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' })
    const path = await copyTaskFolder(project, destination)
    expect(await readFile(join(path, 'keep'), 'utf8')).toBe('original')
    await expect(stat(join(project, 'interrupted'))).rejects.toMatchObject({ code: 'ENOENT' })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('keeps group edits private and flags concurrent source edits, including a new file under a removed directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-folder-'))
  try {
    const project = join(root, 'project')
    await mkdir(join(project, 'drafts'), { recursive: true })
    await writeFile(join(project, 'plan.md'), 'base')
    const first = join(root, 'first')
    const firstFiles = await copyTaskFolder(project, first)
    const otherFiles = await copyTaskFolder(project, join(root, 'second'))
    await writeFile(join(firstFiles, 'plan.md'), 'group edit')
    await rm(join(firstFiles, 'drafts'), { recursive: true })
    expect(await readFile(join(project, 'plan.md'), 'utf8')).toBe('base')
    expect(await readFile(join(otherFiles, 'plan.md'), 'utf8')).toBe('base')

    await writeFile(join(project, 'plan.md'), 'user edit')
    await writeFile(join(project, 'drafts', 'keep.md'), 'added after snapshot')
    expect(await compareTaskFolder(project, first)).toEqual([
      { path: 'drafts', kind: 'deleted', conflict: true },
      { path: 'plan.md', kind: 'modified', conflict: true }
    ])
    expect(await readFile(join(project, 'drafts', 'keep.md'), 'utf8')).toBe('added after snapshot')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
