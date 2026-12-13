import { lstat, mkdir, mkdtemp, readFile, realpath, rm, rmdir } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { syncDirectory, writeTempFileDurable } from '../filesystem/durable-file-write'
import { openLocalRegularFile } from '../filesystem/local-file-io/local-regular-file-read'
import { withFileTransactionLock } from '../filesystem/file-transaction-lock'
import { realFolderUnderRoot } from '../filesystem/real-folder-under-root'
import { writeSidecarSnapshot } from '../filesystem/sidecar-snapshot-file'
import { assertWindowsUsableEntryName } from '../filesystem/windows-entry-name'
import {
  linkWithoutReplacing,
  restoreHeldFileAt,
  publishWhileFileMatches
} from '../filesystem/guarded-file-hold'
import {
  inspectTaskEntry,
  readTaskFolderBaselineDocument,
  taskApplyRevision,
  taskEntrySignature,
  writeTaskFolderBaselineDocument
} from './bot-task-folder-baseline'

const conflict = () =>
  new Error('The task copy or project changed. Refresh folder changes and review again.')

async function checkedTarget(root: string, key: string, allowMissingParent = false) {
  const segments = key.split('/')
  if (
    isAbsolute(key) ||
    key.includes('\0') ||
    segments.some(
      (s) =>
        !s ||
        s === '.' ||
        s === '..' ||
        s.toLowerCase() === '.git' ||
        (process.platform === 'win32' && /[:\\]/.test(s))
    )
  ) {
    throw new Error('Invalid task file path.')
  }
  const parentState = await realFolderUnderRoot(root, root, segments.slice(0, -1))
  if (parentState !== 'real' && !(parentState === 'missing' && allowMissingParent)) {
    throw new Error(
      'Apply the parent directory first. Linked parent directories cannot be applied.'
    )
  }
  const target = join(root, ...segments)
  if (process.platform === 'win32') {
    for (const segment of segments) {
      assertWindowsUsableEntryName(segment)
    }
  }
  return target
}

export async function applyTaskFolderChange(
  source: string,
  parent: string,
  path: string,
  revision: string
): Promise<void> {
  const root = await realpath(source)
  if ((await readFile(join(parent, 'source-root'), 'utf8')) !== root) {
    throw new Error('The project folder has moved.')
  }
  const files = join(parent, 'files')
  if ((await lstat(files)).isSymbolicLink()) {
    throw conflict()
  }
  const output = await checkedTarget(await realpath(files), path, true)
  const target = await checkedTarget(root, path, true)
  const key = taskApplyRevision(target, undefined)
  await withFileTransactionLock(join(dirname(parent), 'apply-locks', key), () =>
    withFileTransactionLock(join(parent, 'baseline.json'), async () => {
      await checkedTarget(root, path, true)
      const journal = join(parent, `apply-${key}.json`)
      const held = await readFile(journal, 'utf8').catch((e: unknown) => {
        if (isDefinitiveAbsence(e)) {
          return null
        }
        throw e
      })
      if (held !== null) {
        const location: unknown = JSON.parse(held)
        if (
          typeof location !== 'string' ||
          dirname(location) !== dirname(target) ||
          !location.startsWith(`${target}.orca-publishing.`)
        ) {
          throw new Error('Invalid task file recovery record.')
        }
        await restoreHeldFileAt(location, target)
        await rm(journal)
      }
      const baselineDoc = await readTaskFolderBaselineDocument(parent)
      const algorithm = baselineDoc.hashAlgorithm
      const before = baselineDoc.signatures.get(path)
      const afterInfo = await inspectTaskEntry(output, algorithm)
      const after = afterInfo?.signature
      if (revision !== taskApplyRevision(path, after, algorithm)) {
        throw conflict()
      }
      const current = await taskEntrySignature(target, algorithm)
      if (current !== after) {
        if (
          before !== current ||
          before === after ||
          before?.startsWith('link:') ||
          after?.startsWith('link:')
        ) {
          throw conflict()
        }
        if (before === 'directory' || after === 'directory') {
          if (!before && after === 'directory') {
            await mkdir(target)
          } else if (before === 'directory' && !after) {
            await rmdir(target)
          } else {
            throw conflict()
          }
        } else {
          const stageDir = await mkdtemp(join(dirname(target), '.orca-task-'))
          const stage = join(stageDir, 'content')
          try {
            if (after !== undefined) {
              const { handle, stats } = await openLocalRegularFile(output)
              try {
                await writeTempFileDurable(
                  stage,
                  stats.size
                    ? handle.createReadStream({ start: 0, end: stats.size - 1 })
                    : Buffer.alloc(0),
                  stats.mode & 0o777
                )
              } finally {
                await handle.close()
              }
              if ((await taskEntrySignature(stage, algorithm)) !== after) {
                throw conflict()
              }
            }
            const publish = async () => {
              await checkedTarget(root, path)
              const applied =
                after !== undefined
                  ? await linkWithoutReplacing(stage, target)
                  : (await taskEntrySignature(target, algorithm)) === undefined
              if (applied) {
                await syncDirectory(dirname(target))
              }
              return applied
            }
            const saved =
              before === undefined
                ? await publish()
                : await publishWhileFileMatches(
                    target,
                    async (moved) => (await taskEntrySignature(moved, algorithm)) === before,
                    publish,
                    async (moved) => {
                      await checkedTarget(root, path)
                      await writeSidecarSnapshot(journal, moved)
                    }
                  )
            if (!saved) {
              throw conflict()
            }
          } finally {
            await rm(stageDir, { force: true, recursive: true })
          }
        }
      }
      if (baselineDoc.version === 1) {
        if (after === undefined) {
          baselineDoc.signatures.delete(path)
        } else {
          baselineDoc.signatures.set(path, after)
        }
      } else if (after === undefined) {
        baselineDoc.entries.delete(path)
      } else if (afterInfo?.v2Entry) {
        baselineDoc.entries.set(path, afterInfo.v2Entry)
      } else {
        throw conflict()
      }
      await writeTaskFolderBaselineDocument(parent, baselineDoc)
      await rm(journal, { force: true })
    })
  )
}
