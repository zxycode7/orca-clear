import { link, mkdir, open, readdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { EvidenceBundleSchema, type EvidenceBundle } from '../../shared/bots/evidence-bundle'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import {
  durableWriteTempPath,
  syncDirectory,
  writeTempFileDurable
} from '../filesystem/durable-file-write'
import {
  assertContainedEvidencePath,
  encodeEvidencePathSegment,
  resolveEvidenceBundlePath,
  resolveEvidenceBundlesRoot
} from './project-evidence-containment'

async function assertIdempotentOrConflict(
  bundleFilePath: string,
  payload: string,
  groupId: string,
  bundleId: string
): Promise<void> {
  if ((await readFile(bundleFilePath, 'utf8')) === payload) {
    return
  }
  throw new OrcaDiagnosticError(
    'E_WORKSPACE_CONFLICT',
    `Evidence bundle "${bundleId}" already exists and is immutable.`,
    {
      remediation: 'Generate a new bundleId instead of mutating an existing evidence bundle.',
      details: { groupId, bundleId }
    }
  )
}

export async function persistImmutableEvidenceBundleJson(
  bundleFilePath: string,
  payload: string,
  groupId: string,
  bundleId: string
): Promise<void> {
  const directory = dirname(bundleFilePath)
  await mkdir(directory, { recursive: true })
  const tmpPath = durableWriteTempPath(bundleFilePath, 'evidence')
  try {
    await writeTempFileDurable(tmpPath, payload)
    try {
      await link(tmpPath, bundleFilePath)
      await syncDirectory(directory)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EEXIST') {
        await assertIdempotentOrConflict(bundleFilePath, payload, groupId, bundleId)
        return
      }
      if (code !== 'EXDEV' && code !== 'EPERM' && code !== 'ENOSYS') {
        throw error
      }
      try {
        const handle = await open(bundleFilePath, 'wx')
        try {
          await handle.writeFile(payload, 'utf8')
          await handle.sync()
        } finally {
          await handle.close()
        }
        await syncDirectory(directory)
      } catch (openError) {
        if ((openError as NodeJS.ErrnoException).code === 'EEXIST') {
          await assertIdempotentOrConflict(bundleFilePath, payload, groupId, bundleId)
          return
        }
        throw openError
      }
    }
  } finally {
    await rm(tmpPath, { force: true }).catch(() => {})
  }
}

export async function readEvidenceBundle(
  groupId: string,
  bundleId: string,
  options: { userDataDir?: string } = {}
): Promise<EvidenceBundle | null> {
  const root = resolveEvidenceBundlesRoot(options.userDataDir)
  const containedPath = await assertContainedEvidencePath(
    root,
    resolveEvidenceBundlePath(groupId, bundleId, options.userDataDir),
    { label: 'evidence bundle file' }
  )
  let rawText: string
  try {
    rawText = await readFile(containedPath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null
    }
    throw error
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawText)
  } catch (error) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Evidence bundle "${bundleId}" contains invalid JSON.`,
      { details: { groupId, bundleId }, cause: error }
    )
  }
  const parsed = EvidenceBundleSchema.safeParse(parsedJson)
  if (!parsed.success) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Evidence bundle "${bundleId}" failed schema validation.`,
      { details: { groupId, bundleId } }
    )
  }
  return parsed.data
}

export async function listEvidenceBundles(
  groupId: string,
  options: { userDataDir?: string } = {}
): Promise<EvidenceBundle[]> {
  const root = resolveEvidenceBundlesRoot(options.userDataDir)
  const groupDir = await assertContainedEvidencePath(
    root,
    resolve(root, encodeEvidencePathSegment(groupId, 'groupId')),
    { label: 'evidence bundle group directory' }
  )
  let entries: string[]
  try {
    entries = await readdir(groupDir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return []
    }
    throw error
  }
  const bundles: EvidenceBundle[] = []
  for (const name of entries) {
    if (!name.endsWith('.json')) {
      continue
    }
    const filePath = await assertContainedEvidencePath(root, join(groupDir, name), {
      label: 'evidence bundle file'
    })
    if (!(await stat(filePath).catch(() => null))?.isFile()) {
      continue
    }
    const parsed = EvidenceBundleSchema.safeParse(JSON.parse(await readFile(filePath, 'utf8')))
    if (parsed.success) {
      bundles.push(parsed.data)
    }
  }
  return bundles.sort((left, right) =>
    right.generatedAt !== left.generatedAt
      ? right.generatedAt - left.generatedAt
      : left.bundleId < right.bundleId
        ? -1
        : left.bundleId > right.bundleId
          ? 1
          : 0
  )
}
