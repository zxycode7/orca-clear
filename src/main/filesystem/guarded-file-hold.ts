import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import { isHardLinkUnsupported } from './hard-link-unsupported-error'
// Per-publish held file naming and crash recovery for guarded file edits, ensuring concurrent
// Orca processes never clobber each other's in-flight hold.
import { createHash, randomUUID } from 'node:crypto'
import { link, lstat, readdir, readlink, rm, symlink } from 'node:fs/promises'
import { openLocalRegularFile } from './local-file-io/local-regular-file-read'
import { basename, dirname, join } from 'node:path'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { errnoCodeOrUnknown } from '../../shared/errors/errno-code'

const HELD_MARKER = '.orca-publishing'

/** Per-publish held path so concurrent Orca processes never clobber each other's in-flight hold. */
export const newHeldPathOf = (target: string): string =>
  `${target}${HELD_MARKER}.${process.pid}.${randomUUID()}`

/** Maps a path-adjacent held name to sit beside `target` when `path` is a dotfile symlink. */
export const heldPathForTarget = (held: string, path: string, target: string): string =>
  target !== path && held.startsWith(path) ? `${target}${held.slice(path.length)}` : held

function isPidAlive(pid: number): boolean {
  if (pid <= 0) {
    return false
  }
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errnoCodeOrUnknown(error) !== 'ESRCH'
  }
}

/** False when `to` exists. A symlink stays one: macOS's link() would follow it. */
export async function linkWithoutReplacing(from: string, to: string): Promise<boolean> {
  try {
    await ((await lstat(from)).isSymbolicLink()
      ? symlink(await readlink(from), to)
      : link(from, to))
    return true
  } catch (error) {
    if (errnoCodeOrUnknown(error) === 'EEXIST') {
      return false
    }
    throw error
  }
}

async function sameBytes(left: string, right: string): Promise<boolean> {
  const a = await openLocalRegularFile(left)
  try {
    const b = await openLocalRegularFile(right)
    try {
      if (a.stats.size !== b.stats.size) {
        return false
      }
      if (a.stats.ino && a.stats.dev === b.stats.dev && a.stats.ino === b.stats.ino) {
        return true
      }
      const n = 64 * 1024
      const ab = Buffer.allocUnsafe(n),
        bb = Buffer.allocUnsafe(n)
      for (let offset = 0; ;) {
        const [ar, br] = await Promise.all([
          a.handle.read(ab, 0, n, offset),
          b.handle.read(bb, 0, n, offset)
        ])
        if (
          ar.bytesRead !== br.bytesRead ||
          !ab.subarray(0, ar.bytesRead).equals(bb.subarray(0, br.bytesRead))
        ) {
          return false
        }
        if (!ar.bytesRead) {
          return true
        }
        offset += ar.bytesRead
      }
    } finally {
      await b.handle.close()
    }
  } finally {
    await a.handle.close()
  }
}

async function keepHeldAt(held: string, dest: string): Promise<boolean> {
  if (
    (await linkWithoutReplacing(held, dest)) ||
    (await sameBytes(held, dest).catch(() => false))
  ) {
    await rm(held, { force: true })
    return true
  }
  return false
}

/** A conflicting save keeps its name; recovery places the earlier file beside it. */
export async function restoreHeldFileAt(held: string, target: string): Promise<boolean> {
  if (
    !(await lstat(held).catch((error: unknown) => {
      if (isDefinitiveAbsence(error)) {
        return null
      }
      throw error
    }))
  ) {
    return false
  }
  if (await keepHeldAt(held, target)) {
    return true
  }
  const hash = createHash('sha256')
  const { handle } = await openLocalRegularFile(held)
  try {
    for await (const part of handle.createReadStream({ autoClose: false })) {
      hash.update(part)
    }
  } finally {
    await handle.close()
  }
  const kept = `${target}.orca-kept-${hash.digest('hex').slice(0, 16)}`
  if (await keepHeldAt(held, kept)) {
    console.warn('[guarded-file] Kept an earlier version beside', target, kept)
    return true
  }
  throw new Error(`Could not put back an earlier version of ${target}`)
}

/**
 * Restores held configs left behind by a crashed Orca publish without touching another live
 * Orca's in-flight hold. Caller must hold `oneAtATime(target)`.
 */
export async function recoverStaleHeldFiles(
  target: string
): Promise<{ recovered: boolean; liveForeignHold: boolean }> {
  const dir = dirname(target)
  const base = basename(target)
  const legacyName = `${base}${HELD_MARKER}`
  const scopedPrefix = `${legacyName}.`
  let entries: string[]
  try {
    entries = await readdir(dir)
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return { recovered: false, liveForeignHold: false }
    }
    throw error
  }
  const stale: string[] = []
  let liveForeignHold = false
  for (const entry of entries) {
    if (entry === legacyName) {
      stale.push(join(dir, entry))
      continue
    }
    if (!entry.startsWith(scopedPrefix)) {
      continue
    }
    const match = /^(\d+)\./.exec(entry.slice(scopedPrefix.length))
    if (!match) {
      continue
    }
    const pid = Number(match[1])
    if (pid !== process.pid && isPidAlive(pid)) {
      liveForeignHold = true
      continue
    }
    stale.push(join(dir, entry))
  }
  // Never restore a stale hold into a target gap while a live publisher still owns that gap.
  if (liveForeignHold || stale.length === 0) {
    return { recovered: false, liveForeignHold }
  }
  let recovered = false
  for (const held of stale) {
    if (await restoreHeldFileAt(held, target)) {
      recovered = true
    }
  }
  return { recovered, liveForeignHold: false }
}

/**
 * Refuses a drive with no hard links (FAT/exFAT, \\wsl$): nothing there publishes without
 * possibly replacing a newer save, so the config is never taken aside on it.
 */
async function assertHardLinks(target: string): Promise<void> {
  const probe = `${target}.${randomUUID()}.link-probe`
  try {
    await link(target, probe)
  } catch (error) {
    if (isHardLinkUnsupported(error)) {
      throw Object.assign(new Error(`Orca can't edit ${target} safely on this drive`), {
        code: errnoCodeOrUnknown(error)
      })
    }
    throw error
  } finally {
    await rm(probe, { force: true }).catch(() => {})
  }
}

export async function publishWhileFileMatches(
  target: string,
  matches: (held: string) => Promise<boolean>,
  publish: () => Promise<boolean>,
  recordHold?: (held: string) => Promise<void>
): Promise<boolean> {
  const held = newHeldPathOf(target)
  try {
    await assertHardLinks(target)
    await recordHold?.(held)
    await renameFileWithWindowsRetryAsync(target, held)
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return false
    }
    throw error
  }
  let published = false
  try {
    if (await matches(held)) {
      published = await publish()
    }
    return published
  } finally {
    // Restore a racing save without replacing anything that took the target name.
    await (published ? rm(held, { force: true }).catch(() => {}) : restoreHeldFileAt(held, target))
  }
}
