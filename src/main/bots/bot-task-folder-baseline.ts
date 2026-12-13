import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readlink } from 'node:fs/promises'
import { join } from 'node:path'
import { blake3 } from '@noble/hashes/blake3'
import { bytesToHex } from '@noble/hashes/utils'
import * as z from 'zod'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import { globIgnoreToRegExp } from '../ipc/filesystem/watcher-process/native-subscriptions/shallow-ignore-glob'

const DEFAULT_CACHE_DIRS = new Set(['.cache', 'node_modules', 'target', 'dist', 'build'])

export type TaskFolderHashAlgorithm = 'sha256' | 'blake3'

export type TaskFolderV2IgnoreRules = {
  defaultIgnores: boolean
  patterns: string[]
}

export type TaskFolderV2BaselineEntry = {
  kind: 'file' | 'directory' | 'link'
  mode: number
  size: number
  mtimeNs: bigint
  hash?: string
  target?: string
}

export type TaskFolderBaselineDocument =
  | { version: 1; hashAlgorithm: 'sha256'; signatures: Map<string, string> }
  | {
      version: 2
      hashAlgorithm: 'blake3'
      ignoreRules?: TaskFolderV2IgnoreRules
      entries: Map<string, TaskFolderV2BaselineEntry>
      signatures: Map<string, string>
    }

export type InspectedTaskEntry = {
  signature: string
  v2Entry?: TaskFolderV2BaselineEntry
}

const FolderBaselineV1Schema = lazyZodSchema(() => z.array(z.tuple([z.string(), z.string()])))
const FolderBaselineV2Schema = lazyZodSchema(() =>
  z.object({
    schemaVersion: z.literal(2),
    hashAlgorithm: z.literal('blake3'),
    ignoreRules: z
      .object({
        defaultIgnores: z.boolean().default(true),
        patterns: z.array(z.string()).default([])
      })
      .optional(),
    entries: z.record(
      z.string(),
      z.object({
        kind: z.enum(['file', 'directory', 'link']),
        mode: z.number().int().nonnegative(),
        size: z.number().int().nonnegative(),
        mtimeNs: z.union([
          z.bigint(),
          z
            .number()
            .int()
            .transform((value) => BigInt(value))
        ]),
        hash: z
          .string()
          .regex(/^[0-9a-f]{64}$/)
          .optional(),
        target: z.string().optional()
      })
    )
  })
)

function baselineV2EntrySignature(entry: TaskFolderV2BaselineEntry): string {
  if (entry.kind === 'directory') {
    return 'directory'
  }
  if (entry.kind === 'link') {
    return `link:${entry.target ?? ''}`
  }
  if (!entry.hash) {
    throw new Error('Invalid v2 baseline file entry: missing hash.')
  }
  return `file:${entry.mode & 0o111}:${entry.hash}`
}

export async function readTaskFolderBaselineDocument(
  parent: string
): Promise<TaskFolderBaselineDocument> {
  const raw = await readFile(join(parent, 'baseline.json'), 'utf8')
  // Preserve exact i128 nanosecond timestamps so subsequent sidecar diffs retain their stat fast path.
  const parsed: unknown = JSON.parse(raw, (key, value: unknown, context?: { source?: string }) =>
    key === 'mtimeNs' &&
    typeof value === 'number' &&
    typeof context?.source === 'string' &&
    /^-?\d+$/.test(context.source)
      ? BigInt(context.source)
      : value
  )
  if (Array.isArray(parsed)) {
    return {
      version: 1,
      hashAlgorithm: 'sha256',
      signatures: new Map(FolderBaselineV1Schema.parse(parsed))
    }
  }
  const v2 = FolderBaselineV2Schema.parse(parsed)
  const entries = new Map<string, TaskFolderV2BaselineEntry>()
  const signatures = new Map<string, string>()
  for (const [path, entry] of Object.entries(v2.entries)) {
    entries.set(path, entry)
    signatures.set(path, baselineV2EntrySignature(entry))
  }
  return { version: 2, hashAlgorithm: 'blake3', ignoreRules: v2.ignoreRules, entries, signatures }
}

export async function readTaskFolderBaseline(parent: string): Promise<Map<string, string>> {
  return (await readTaskFolderBaselineDocument(parent)).signatures
}

function serializeV2Baseline(doc: Extract<TaskFolderBaselineDocument, { version: 2 }>): string {
  const parts = ['"schemaVersion":2', '"hashAlgorithm":"blake3"']
  if (doc.ignoreRules !== undefined) {
    parts.push(`"ignoreRules":${JSON.stringify(doc.ignoreRules)}`)
  }
  const entryParts: string[] = []
  for (const key of [...doc.entries.keys()].sort()) {
    const entry = doc.entries.get(key)
    if (!entry) {
      continue
    }
    const fields = [
      `"kind":${JSON.stringify(entry.kind)}`,
      `"mode":${entry.mode}`,
      `"size":${entry.size}`,
      `"mtimeNs":${entry.mtimeNs.toString()}`
    ]
    if (entry.hash !== undefined) {
      fields.push(`"hash":${JSON.stringify(entry.hash)}`)
    }
    if (entry.target !== undefined) {
      fields.push(`"target":${JSON.stringify(entry.target)}`)
    }
    entryParts.push(`${JSON.stringify(key)}:{${fields.join(',')}}`)
  }
  parts.push(`"entries":{${entryParts.join(',')}}`)
  return `{${parts.join(',')}}`
}

export async function writeTaskFolderBaselineDocument(
  parent: string,
  doc: TaskFolderBaselineDocument
): Promise<void> {
  const file = join(parent, 'baseline.json')
  const payload = doc.version === 1 ? JSON.stringify([...doc.signatures]) : serializeV2Baseline(doc)
  await writeFileDurable(durableWriteTempPath(file), file, payload, 0o600)
}

function normalizeEntryMode(rawMode: number, isDir: boolean): number {
  if (process.platform === 'win32') {
    return isDir ? 0o755 : (rawMode & 0o222) === 0 ? 0o444 : 0o644
  }
  return rawMode & 0o777
}

async function hashFileHex(path: string, algorithm: TaskFolderHashAlgorithm): Promise<string> {
  if (algorithm === 'blake3') {
    const hash = blake3.create()
    for await (const chunk of createReadStream(path)) {
      hash.update(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    }
    return bytesToHex(hash.digest())
  }
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

export async function inspectTaskEntry(
  path: string,
  algorithm: TaskFolderHashAlgorithm = 'sha256'
): Promise<InspectedTaskEntry | undefined> {
  const stats = await lstat(path, { bigint: true }).catch((error: unknown) => {
    if (isDefinitiveAbsence(error)) {
      return undefined
    }
    throw error
  })
  if (!stats) {
    return undefined
  }
  const mode = normalizeEntryMode(Number(stats.mode), stats.isDirectory())
  if (stats.isDirectory()) {
    return {
      signature: 'directory',
      ...(algorithm === 'blake3'
        ? { v2Entry: { kind: 'directory' as const, mode, size: 0, mtimeNs: stats.mtimeNs } }
        : {})
    }
  }
  if (stats.isSymbolicLink()) {
    const target = await readlink(path)
    return {
      signature: `link:${target}`,
      ...(algorithm === 'blake3'
        ? {
            v2Entry: {
              kind: 'link' as const,
              mode,
              size: Buffer.byteLength(target, 'utf8'),
              mtimeNs: stats.mtimeNs,
              target
            }
          }
        : {})
    }
  }
  if (!stats.isFile()) {
    throw new Error(`Unsupported entry in task folder: ${path}`)
  }
  const digest = await hashFileHex(path, algorithm)
  return {
    signature: `file:${mode & 0o111}:${digest}`,
    ...(algorithm === 'blake3'
      ? {
          v2Entry: {
            kind: 'file' as const,
            mode,
            size: Number(stats.size),
            mtimeNs: stats.mtimeNs,
            hash: digest
          }
        }
      : {})
  }
}

export async function taskEntrySignature(
  path: string,
  algorithm: TaskFolderHashAlgorithm = 'sha256'
): Promise<string | undefined> {
  return (await inspectTaskEntry(path, algorithm))?.signature
}

export function taskApplyRevision(
  path: string,
  after: string | undefined,
  algorithm: TaskFolderHashAlgorithm = 'sha256'
): string {
  const payload = JSON.stringify([path, after ?? null])
  if (algorithm === 'blake3') {
    return bytesToHex(blake3(Buffer.from(payload, 'utf8')))
  }
  return createHash('sha256').update(payload).digest('hex')
}

export function createTaskFolderIgnorePredicate(
  config: TaskFolderV2IgnoreRules | undefined
): (relPath: string, name: string, isDir: boolean) => boolean {
  if (!config) {
    return (_relPath, name) => name.toLowerCase() === '.git'
  }
  const rules = config.patterns.flatMap((raw) => {
    const trimmed = raw.trim()
    if (!trimmed || trimmed.startsWith('#')) {
      return []
    }
    const negated = trimmed.startsWith('!')
    const unescaped = negated
      ? trimmed.slice(1)
      : trimmed.startsWith('\\!') || trimmed.startsWith('\\#')
        ? trimmed.slice(1)
        : trimmed
    const normalized = unescaped.replaceAll('\\', '/')
    const dirOnly = normalized.endsWith('/')
    const withoutSlash = dirOnly ? normalized.slice(0, -1) : normalized
    const anchored = withoutSlash.startsWith('/')
    const pattern = anchored ? withoutSlash.slice(1) : withoutSlash
    if (!pattern) {
      return []
    }
    const glob = anchored || pattern.includes('/') ? pattern : `**/${pattern}`
    const regex = new RegExp(globIgnoreToRegExp(glob).source.replace(/\(\?:\\\/\.\*\)\?\$$/, '$'))
    return [{ negated, dirOnly, regex }]
  })
  return (relPath, name, isDir) => {
    if (name.toLowerCase() === '.git') {
      return true
    }
    let ignored = config.defaultIgnores && isDir && DEFAULT_CACHE_DIRS.has(name)
    for (const rule of rules) {
      if (!rule.dirOnly || isDir) {
        if (rule.regex.test(relPath)) {
          ignored = !rule.negated
        }
      }
    }
    return ignored
  }
}
