import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import * as z from 'zod'
import type { BotTaskFolderChange } from '../../shared/bots/bot-task-workspace'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { rustSidecarCandidates } from '../ipc/filesystem/watcher-process/child-lifecycle/rust-sidecar-discovery'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot
} from '../worker-threads/worker-thread-entry-path'

const SNAPSHOT_MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const UNSUPPORTED_SPAWN_CODES = new Set(['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'ENOTDIR'])

export type TaskFolderSnapshotOptions = {
  /** Override the orca-sidecar binary path, or pass null to force the Node.js implementation. */
  sidecarBin?: string | null
  ignoreFile?: string
  noDefaultIgnores?: boolean
}

export type SidecarRunOutcome<T> =
  | { status: 'ok'; data: T }
  | { status: 'unsupported' }
  | { status: 'error'; error: Error }

const SnapshotCreateSummarySchema = lazyZodSchema(() =>
  z.object({
    ok: z.literal(true),
    files: z.number().int().nonnegative(),
    reflinked: z.number().int().nonnegative(),
    copied: z.number().int().nonnegative(),
    directories: z.number().int().nonnegative(),
    links: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative()
  })
)

const SnapshotDiffOutputSchema = lazyZodSchema(() =>
  z.array(
    z.object({
      path: z.string(),
      kind: z.enum(['added', 'modified', 'deleted']),
      sourceChanged: z.boolean(),
      conflict: z.boolean(),
      copyRevision: z.string().regex(/^[0-9a-f]{64}$/),
      sourceRevision: z.string().regex(/^[0-9a-f]{64}$/),
      applyRevision: z
        .string()
        .regex(/^[0-9a-f]{64}$/)
        .optional(),
      typeChanged: z.boolean().optional()
    })
  )
)

async function isExecutableFile(candidate: string): Promise<boolean> {
  const mode = process.platform === 'win32' ? constants.F_OK : constants.X_OK
  try {
    await access(candidate, mode)
    return (await stat(candidate)).isFile()
  } catch {
    return false
  }
}

export async function resolveSnapshotSidecarBinary(
  override?: string | null
): Promise<string | null> {
  if (override === null) {
    return null
  }
  if (override !== undefined) {
    const trimmed = override.trim()
    return trimmed && (await isExecutableFile(trimmed)) ? trimmed : null
  }
  if (process.env.ORCA_USE_RUST_SNAPSHOT === '0') {
    return null
  }
  if (process.env.ORCA_SIDECAR_BIN !== undefined) {
    const envBin = process.env.ORCA_SIDECAR_BIN.trim()
    return envBin && (await isExecutableFile(envBin)) ? envBin : null
  }
  const layout = currentWorkerEntryLayout(__dirname)
  const checkoutRoot = resolveDevCheckoutRoot(layout)
  const binName = process.platform === 'win32' ? 'orca-sidecar.exe' : 'orca-sidecar'
  const candidates = [
    ...rustSidecarCandidates(layout),
    ...(checkoutRoot ? [join(checkoutRoot, 'native/orca-sidecar/target/debug', binName)] : [])
  ]
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) {
      return candidate
    }
  }
  return null
}

function formatSidecarError(
  stderr: string,
  code: number | null,
  signal: NodeJS.Signals | null
): Error {
  const cleaned = stderr.trim().replace(/^\[orca-sidecar\]\s*(?:snapshot error|fatal):\s*/i, '')
  const message =
    cleaned ||
    (signal
      ? `orca-sidecar snapshot terminated by signal ${signal}`
      : `orca-sidecar snapshot exited with code ${code ?? 'unknown'}`)
  const error = new Error(message)
  if (/No space left on device|\bos error 28\b|ENOSPC/i.test(message)) {
    Object.assign(error, { code: 'ENOSPC' })
  }
  return error
}

async function runSidecarJson<T>(
  sidecarBin: string,
  args: readonly string[],
  schema: { parse(input: unknown): T }
): Promise<SidecarRunOutcome<T>> {
  let result
  try {
    result = await runProcess({
      program: sidecarBin,
      args,
      timeoutMs: null,
      maxOutputBytes: SNAPSHOT_MAX_OUTPUT_BYTES
    })
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      typeof error.code === 'string' &&
      UNSUPPORTED_SPAWN_CODES.has(error.code)
    ) {
      return { status: 'unsupported' }
    }
    return { status: 'error', error: error instanceof Error ? error : new Error(String(error)) }
  }
  if (result.code !== 0) {
    if (
      /unknown subcommand:\s*snapshot\b|unknown snapshot action\b|unrecognized subcommand/i.test(
        result.stderr
      )
    ) {
      return { status: 'unsupported' }
    }
    return { status: 'error', error: formatSidecarError(result.stderr, result.code, result.signal) }
  }
  if (result.outputTruncated) {
    return {
      status: 'error',
      error: new Error('orca-sidecar snapshot output exceeded buffer limit.')
    }
  }
  try {
    return { status: 'ok', data: schema.parse(JSON.parse(result.stdout)) }
  } catch (error) {
    return { status: 'error', error: error instanceof Error ? error : new Error(String(error)) }
  }
}

export async function runSidecarSnapshotCreate(
  source: string,
  dest: string,
  baseline: string,
  options?: TaskFolderSnapshotOptions
): Promise<SidecarRunOutcome<z.infer<typeof SnapshotCreateSummarySchema>>> {
  const sidecarBin = await resolveSnapshotSidecarBinary(options?.sidecarBin)
  if (!sidecarBin) {
    return { status: 'unsupported' }
  }
  const args = [
    'snapshot',
    'create',
    '--source',
    source,
    '--dest',
    dest,
    '--baseline',
    baseline,
    ...(options?.ignoreFile ? ['--ignore-file', options.ignoreFile] : []),
    ...(options?.noDefaultIgnores ? ['--no-default-ignores'] : [])
  ]
  return runSidecarJson(sidecarBin, args, SnapshotCreateSummarySchema)
}

export async function runSidecarSnapshotDiff(
  source: string,
  copy: string,
  baseline: string,
  options?: TaskFolderSnapshotOptions
): Promise<SidecarRunOutcome<BotTaskFolderChange[]>> {
  const sidecarBin = await resolveSnapshotSidecarBinary(options?.sidecarBin)
  if (!sidecarBin) {
    return { status: 'unsupported' }
  }
  const args = [
    'snapshot',
    'diff',
    '--source',
    source,
    '--copy',
    copy,
    '--baseline',
    baseline,
    ...(options?.ignoreFile ? ['--ignore-file', options.ignoreFile] : []),
    ...(options?.noDefaultIgnores ? ['--no-default-ignores'] : [])
  ]
  const outcome = await runSidecarJson(sidecarBin, args, SnapshotDiffOutputSchema)
  if (outcome.status !== 'ok') {
    return outcome
  }
  return {
    status: 'ok',
    data: outcome.data.map((change) => ({
      path: change.path,
      kind: change.kind,
      conflict: change.conflict,
      ...(change.applyRevision !== undefined ? { applyRevision: change.applyRevision } : {})
    }))
  }
}
