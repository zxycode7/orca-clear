import { lstat, readdir, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { hasForbiddenMemoryPath } from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'

export type ContainedTreeEntry = {
  relativePath: string
  absolutePath: string
  kind: 'file' | 'directory'
}

export function isWithinResolvedRoot(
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

export async function resolveNearestRealpath(targetPath: string): Promise<string> {
  let cursor = resolve(targetPath)
  const pending: string[] = []
  while (true) {
    try {
      const real = await realpath(cursor)
      return pending.length > 0 ? join(real, ...pending.toReversed()) : real
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw error
      }
      const parent = dirname(cursor)
      if (parent === cursor) {
        return resolve(targetPath)
      }
      pending.push(cursor.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      cursor = parent
    }
  }
}

export function validateTeamPackRelativePath(rawPath: string, fieldName: string): string {
  const trimmed = rawPath.trim()
  if (!trimmed || trimmed.includes('\0')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} must be a non-empty relative path.`
    )
  }
  const normalized = trimmed.replaceAll('\\', '/')
  if (
    normalized.startsWith('/') ||
    normalized.startsWith('//') ||
    normalized.startsWith('~') ||
    /^[A-Za-z]:/.test(normalized)
  ) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${rawPath}" must be relative to the team pack root.`
    )
  }
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 0 || segments.some((segment) => segment === '.' || segment === '..')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${rawPath}" cannot traverse outside the team pack root.`
    )
  }
  const canonical = segments.join('/')
  if (hasForbiddenMemoryPath(canonical)) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `${fieldName} "${rawPath}" references a forbidden Bot memory path.`
    )
  }
  return canonical
}

export async function assertTeamPackContainedPath(
  packRoot: string,
  relativePath: string,
  fieldName: string
): Promise<{ absolutePath: string; relativePath: string }> {
  const canonicalRel = validateTeamPackRelativePath(relativePath, fieldName)
  const resolvedRoot = resolve(packRoot)
  const candidate = resolve(resolvedRoot, canonicalRel)
  if (!isWithinResolvedRoot(resolvedRoot, candidate, false)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${relativePath}" escapes the team pack root.`
    )
  }
  const [realRoot, realTarget] = await Promise.all([
    resolveNearestRealpath(resolvedRoot),
    resolveNearestRealpath(candidate)
  ])
  if (!isWithinResolvedRoot(realRoot, realTarget, false)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${fieldName} "${relativePath}" resolves via symlink outside the team pack root.`
    )
  }
  return { absolutePath: candidate, relativePath: canonicalRel }
}

/** Walks every entry inside a pack root, verifying symlinks never escape the root boundary. */
export async function walkContainedTeamPackTree(packRoot: string): Promise<ContainedTreeEntry[]> {
  const resolvedRoot = resolve(packRoot)
  const realRoot = await realpath(resolvedRoot)
  const entries: ContainedTreeEntry[] = []

  const visitDir = async (currentAbs: string, currentRel: string, depth: number): Promise<void> => {
    if (depth > 12) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_BOUNDARY',
        'Team pack directory nesting exceeds maximum depth (12).'
      )
    }
    const items = await readdir(currentAbs)
    items.sort()
    for (const name of items) {
      const childAbs = join(currentAbs, name)
      const childRel = currentRel ? `${currentRel}/${name}` : name
      const info = await lstat(childAbs)
      if (info.isSymbolicLink()) {
        const resolvedLink = await realpath(childAbs).catch(() => null)
        if (!resolvedLink || !isWithinResolvedRoot(realRoot, resolvedLink, false)) {
          throw new OrcaDiagnosticError(
            'E_WORKSPACE_BOUNDARY',
            `Symlink "${childRel}" points outside the team pack boundary.`,
            { details: { path: childRel } }
          )
        }
        const targetInfo = await lstat(resolvedLink)
        if (targetInfo.isDirectory()) {
          entries.push({ relativePath: childRel, absolutePath: childAbs, kind: 'directory' })
          await visitDir(childAbs, childRel, depth + 1)
        } else {
          entries.push({ relativePath: childRel, absolutePath: childAbs, kind: 'file' })
        }
        continue
      }
      if (info.isDirectory()) {
        entries.push({ relativePath: childRel, absolutePath: childAbs, kind: 'directory' })
        await visitDir(childAbs, childRel, depth + 1)
      } else if (info.isFile()) {
        entries.push({ relativePath: childRel, absolutePath: childAbs, kind: 'file' })
      }
    }
  }

  await visitDir(resolvedRoot, '', 0)
  return entries
}
