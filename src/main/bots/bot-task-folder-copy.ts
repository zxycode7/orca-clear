import { createHash } from 'node:crypto'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { constants, createReadStream } from 'node:fs'
import { lstat, mkdir, readFile, readlink, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, posix } from 'node:path'
import * as z from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { BotTaskFolderChange } from '../../shared/bots/bot-task-workspace'
import { copyPath } from '../../shared/copy-path'
import { removeTree } from '../../shared/file-write/windows-transient-lock-removal'
import { readdirWithFileTypes } from '../filesystem/asar-transparent-fs'
import { canonicalPath } from '../filesystem/nearest-existing-realpath'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'

const FolderBaseline = lazyZodSchema(() => z.array(z.tuple([z.string(), z.string()])))

export async function readTaskFolderBaseline(parent: string) {
  return new Map(
    FolderBaseline.parse(JSON.parse(await readFile(join(parent, 'baseline.json'), 'utf8')))
  )
}

export async function taskEntrySignature(path: string): Promise<string | undefined> {
  const stats = await lstat(path).catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return undefined
    }
    throw error
  })
  if (!stats) {
    return undefined
  }
  if (stats.isDirectory()) {
    return 'directory'
  }
  if (stats.isSymbolicLink()) {
    return `link:${await readlink(path)}`
  }
  if (!stats.isFile()) {
    throw new Error(`Unsupported entry in task folder: ${path}`)
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return `file:${stats.mode & 0o111}:${hash.digest('hex')}`
}
export function taskApplyRevision(path: string, after: string | undefined): string {
  return createHash('sha256')
    .update(JSON.stringify([path, after ?? null]))
    .digest('hex')
}

async function directoryEntries(root: string, validateLinks = false): Promise<Map<string, string>> {
  const entries = new Map<string, string>()
  async function visit(parent: string): Promise<void> {
    for (const file of await readdirWithFileTypes(join(root, parent))) {
      if (file.name.toLowerCase() === '.git') {
        continue
      }
      const key = parent ? `${parent}/${file.name}` : file.name
      const path = join(root, key)
      if (file.isDirectory()) {
        entries.set(key, 'directory')
        await visit(key)
      } else if (file.isSymbolicLink()) {
        const target = await readlink(path)
        if (
          validateLinks &&
          (isAbsolute(target) ||
            !isDescendantOrEqualExact(resolve(dirname(path), target), root) ||
            !isDescendantOrEqualExact(await realpath(path), root))
        ) {
          throw new Error(`Link cannot be isolated in a task folder: ${key}`)
        }
        entries.set(key, `link:${target}`)
      } else if (file.isFile()) {
        const signature = await taskEntrySignature(path)
        if (!signature?.startsWith('file:')) {
          throw new Error(`File changed while reading the task folder: ${key}`)
        }
        entries.set(key, signature)
      } else {
        throw new Error(`Unsupported entry in task folder: ${key}`)
      }
    }
  }
  await visit('')
  return entries
}

/** Publish a private copy only after the entire baseline is written; the caller owns a fresh destination. */
export async function copyTaskFolder(source: string, parent: string): Promise<string> {
  const original = await realpath(source)
  const destination = await canonicalPath(parent)
  if (
    isDescendantOrEqualExact(destination, original) ||
    isDescendantOrEqualExact(original, destination)
  ) {
    throw new Error('Task copy and project folder must not contain each other.')
  }
  await mkdir(dirname(destination), { recursive: true, mode: 0o700 })
  await mkdir(destination, { mode: 0o700 })
  const workspace = join(destination, 'files')
  try {
    await copyPath(original, workspace, {
      recursive: true,
      force: false,
      errorOnExist: true,
      mode: constants.COPYFILE_FICLONE,
      verbatimSymlinks: true,
      filter: async (path) => {
        if (basename(path).toLowerCase() === '.git') {
          return false
        }
        const entry = await lstat(path)
        if (entry.isSymbolicLink()) {
          const target = await readlink(path)
          if (
            isAbsolute(target) ||
            !isDescendantOrEqualExact(resolve(dirname(path), target), original) ||
            !isDescendantOrEqualExact(await realpath(path), original)
          ) {
            throw new Error(`Link cannot be isolated in a task folder: ${relative(original, path)}`)
          }
        }
        return true
      }
    })
    const baseline = await directoryEntries(workspace, true)
    await writeFile(join(destination, 'source-root'), original, { flag: 'wx', mode: 0o600 })
    await writeFile(join(destination, 'baseline.json'), JSON.stringify([...baseline]), {
      flag: 'wx',
      mode: 0o600
    })
    return workspace
  } catch (error) {
    await removeTree(destination)
    throw error
  }
}

/** Compare all three trees before a person integrates changes; this read never writes the project. */
export async function compareTaskFolder(
  source: string,
  parent: string
): Promise<BotTaskFolderChange[]> {
  const originalRoot = await realpath(source)
  const files = join(parent, 'files')
  if (
    (await readFile(join(parent, 'source-root'), 'utf8')) !== originalRoot ||
    (await lstat(files)).isSymbolicLink()
  ) {
    throw new Error('The original project or task directory has moved.')
  }
  const base = await readTaskFolderBaseline(parent)
  const [copy, original] = await Promise.all([
    directoryEntries(files),
    directoryEntries(originalRoot)
  ])
  const sourceChangedUnder = new Set<string>()
  for (const key of new Set([...base.keys(), ...original.keys()])) {
    if (base.get(key) === original.get(key)) {
      continue
    }
    for (
      let dir = posix.dirname(key);
      dir !== '.' && !sourceChangedUnder.has(dir);
      dir = posix.dirname(dir)
    ) {
      sourceChangedUnder.add(dir)
    }
  }
  const changes: BotTaskFolderChange[] = []
  for (const path of [...new Set([...base.keys(), ...copy.keys()])].sort()) {
    const before = base.get(path)
    const after = copy.get(path)
    if (before === after) {
      continue
    }
    const current = original.get(path)
    let conflict = current !== before && current !== after
    if (after !== 'directory' && current === 'directory' && sourceChangedUnder.has(path)) {
      conflict = true
    }
    for (let dir = posix.dirname(path); !conflict && dir !== '.'; dir = posix.dirname(dir)) {
      const sourceParent = original.get(dir)
      if (sourceParent !== 'directory' && sourceParent !== base.get(dir)) {
        conflict = true
      }
    }
    changes.push({
      path,
      kind: before === undefined ? 'added' : after === undefined ? 'deleted' : 'modified',
      conflict,
      ...(!conflict &&
      (before === undefined ||
        after === undefined ||
        before?.split(':', 1)[0] === after?.split(':', 1)[0]) &&
      !before?.startsWith('link:') &&
      !after?.startsWith('link:')
        ? { applyRevision: taskApplyRevision(path, after) }
        : {})
    })
  }
  return changes
}
