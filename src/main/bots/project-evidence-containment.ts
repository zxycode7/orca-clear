import { createHash } from 'node:crypto'
import { lstat, realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'

export const EVIDENCE_BUNDLES_DIR_NAME = 'evidence-bundles'
export const AGENDA_ARTIFACTS_DIR_NAME = 'agenda-artifacts'

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/
const WINDOWS_DRIVE_PREFIX_PATTERN = /^[A-Za-z]:/u

export function encodeEvidencePathSegment(raw: string, label: string): string {
  const trimmed = raw.trim()
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('\0') ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..')
  ) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Invalid evidence bundle path segment for ${label}.`,
      { details: { segment: label } }
    )
  }
  if (SAFE_SEGMENT_PATTERN.test(trimmed) && trimmed.length <= 96) {
    return trimmed
  }
  const slug = trimmed.replace(/[^A-Za-z0-9._-]+/gu, '_').slice(0, 48) || 'id'
  const hash = createHash('sha256').update(trimmed).digest('hex').slice(0, 12)
  return `${slug}-${hash}`
}

export function resolveEvidenceBundlesRoot(userDataDir?: string): string {
  return resolve(userDataDir ?? getCanonicalUserDataPath(), EVIDENCE_BUNDLES_DIR_NAME)
}

export function resolveEvidenceBundlePath(
  groupId: string,
  bundleId: string,
  userDataDir?: string
): string {
  const root = resolveEvidenceBundlesRoot(userDataDir)
  const groupSegment = encodeEvidencePathSegment(groupId, 'groupId')
  const bundleSegment = encodeEvidencePathSegment(bundleId, 'bundleId')
  return resolve(root, groupSegment, `${bundleSegment}.json`)
}

function isWithinResolvedRoot(
  resolvedRoot: string,
  resolvedTarget: string,
  allowEqual: boolean
): boolean {
  const rel = relative(resolvedRoot, resolvedTarget)
  if (!rel) {
    return allowEqual
  }
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}

async function resolveNearestExistingRealpath(targetPath: string): Promise<string> {
  let cursor = resolve(targetPath)
  const pendingSegments: string[] = []
  while (true) {
    try {
      const real = await realpath(cursor)
      return pendingSegments.length > 0 ? join(real, ...pendingSegments.toReversed()) : real
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error
      }
      const parent = dirname(cursor)
      if (parent === cursor) {
        return resolve(targetPath)
      }
      pendingSegments.push(cursor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      cursor = parent
    }
  }
}

export async function assertContainedEvidencePath(
  rootDir: string,
  candidatePath: string,
  options: { allowEqual?: boolean; label?: string } = {}
): Promise<string> {
  const resolvedRoot = resolve(rootDir)
  const resolvedTarget = resolve(candidatePath)
  const allowEqual = options.allowEqual === true
  if (!isWithinResolvedRoot(resolvedRoot, resolvedTarget, allowEqual)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${options.label ?? 'Target path'} escapes the allowed boundary.`
    )
  }
  const [realRoot, realTarget] = await Promise.all([
    resolveNearestExistingRealpath(resolvedRoot),
    resolveNearestExistingRealpath(resolvedTarget)
  ])
  if (!isWithinResolvedRoot(realRoot, realTarget, allowEqual)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${options.label ?? 'Target path'} resolves via symlink outside the allowed boundary.`
    )
  }
  return resolvedTarget
}

export async function verifyContainedArtifactPath(
  candidatePath: string,
  allowedRoots: readonly string[],
  label = 'visualProof'
): Promise<string> {
  const trimmed = candidatePath.trim()
  if (!trimmed || trimmed.includes('\0') || /[\r\n]/u.test(trimmed)) {
    throw new OrcaDiagnosticError('E_WORKSPACE_BOUNDARY', `Invalid path for ${label}.`, {
      details: { field: label }
    })
  }
  const normalizedRoots = [...new Set(allowedRoots.map((root) => root.trim()).filter(Boolean))].map(
    (root) => resolve(root)
  )
  if (normalizedRoots.length === 0) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `No allowed artifact roots are configured to validate ${label}.`,
      { details: { field: label } }
    )
  }

  const rootRealpaths = await Promise.all(
    normalizedRoots.map((root) => resolveNearestExistingRealpath(root))
  )

  type RootCheck =
    | { kind: 'contained'; path: string; exists: boolean }
    | { kind: 'outside-lexical' }
    | { kind: 'symlink-escape' }
    | { kind: 'directory' }

  const checkAgainstRoot = async (
    root: string,
    realRoot: string,
    resolvedCandidate: string
  ): Promise<RootCheck> => {
    if (!isWithinResolvedRoot(root, resolvedCandidate, false)) {
      return { kind: 'outside-lexical' }
    }
    const realCandidate = await resolveNearestExistingRealpath(resolvedCandidate)
    if (!isWithinResolvedRoot(realRoot, realCandidate, false)) {
      return { kind: 'symlink-escape' }
    }
    const directInfo = await lstat(resolvedCandidate).catch(() => null)
    if (directInfo?.isDirectory()) {
      return { kind: 'directory' }
    }
    const resolvedInfo = await stat(resolvedCandidate).catch(() => null)
    if (resolvedInfo?.isDirectory()) {
      return { kind: 'directory' }
    }
    return { kind: 'contained', path: resolvedCandidate, exists: resolvedInfo?.isFile() === true }
  }

  if (isAbsolute(trimmed) || WINDOWS_DRIVE_PREFIX_PATTERN.test(trimmed)) {
    const resolvedCandidate = resolve(trimmed)
    for (let index = 0; index < normalizedRoots.length; index += 1) {
      const outcome = await checkAgainstRoot(
        normalizedRoots[index]!,
        rootRealpaths[index]!,
        resolvedCandidate
      )
      if (outcome.kind === 'symlink-escape') {
        throw new OrcaDiagnosticError(
          'E_WORKSPACE_BOUNDARY',
          `${label} resolves via symlink outside allowed workspace or artifact roots.`,
          { details: { field: label } }
        )
      }
      if (outcome.kind === 'contained') {
        return outcome.path
      }
    }
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${label} path escapes allowed workspace or artifact roots.`,
      { details: { field: label } }
    )
  }

  let existingMatch: string | null = null
  let fallbackContained: string | null = null
  for (let index = 0; index < normalizedRoots.length; index += 1) {
    const root = normalizedRoots[index]!
    const outcome = await checkAgainstRoot(root, rootRealpaths[index]!, resolve(root, trimmed))
    if (outcome.kind === 'symlink-escape') {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_BOUNDARY',
        `${label} resolves via symlink outside allowed workspace or artifact roots.`,
        { details: { field: label } }
      )
    }
    if (outcome.kind !== 'contained') {
      continue
    }
    if (outcome.exists) {
      existingMatch ??= outcome.path
    } else {
      fallbackContained ??= outcome.path
    }
  }

  const matched = existingMatch ?? fallbackContained
  if (matched !== null) {
    return matched
  }
  throw new OrcaDiagnosticError(
    'E_WORKSPACE_BOUNDARY',
    `${label} path escapes allowed workspace or artifact roots.`,
    { details: { field: label } }
  )
}
