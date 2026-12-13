import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { validateRelativeWorkspacePath } from '../../shared/bots/project-agenda-graph-validation'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'

export const AGENDA_ARTIFACTS_DIR_NAME = 'agenda-artifacts'
export const MAX_GATE_LOG_BYTES = 512 * 1024

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9._-]+$/

export type AgendaArtifactLocation = {
  absolutePath: string
  relativePath: string
  bytesWritten: number
  truncated: boolean
}

export type WriteAgendaGateLogInput = {
  groupId: string
  planId: string
  itemId: string
  gateId: string
  attempt: number
  content: string
  artifactBaseDir?: string
  maxBytes?: number
}

export function resolveAgendaArtifactsRoot(artifactBaseDir?: string): string {
  return resolve(artifactBaseDir ?? getCanonicalUserDataPath(), AGENDA_ARTIFACTS_DIR_NAME)
}

function encodeSafeSegment(raw: string, label: string): string {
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
      `Invalid artifact path segment for ${label}.`,
      { details: { segment: label } }
    )
  }
  if (SAFE_SEGMENT_PATTERN.test(trimmed) && trimmed.length <= 80) {
    return trimmed
  }
  const slug = trimmed.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 48) || 'id'
  const hash = createHash('sha256').update(trimmed).digest('hex').slice(0, 12)
  return `${slug}-${hash}`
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

export async function assertContainedPath(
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
  const realRoot = await resolveNearestExistingRealpath(resolvedRoot)
  const realTarget = await resolveNearestExistingRealpath(resolvedTarget)
  if (!isWithinResolvedRoot(realRoot, realTarget, allowEqual)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `${options.label ?? 'Target path'} resolves via symlink outside the allowed boundary.`
    )
  }
  return resolvedTarget
}

export async function resolveWorkspaceScopedPath(
  workspaceRoot: string,
  relativeTarget: string,
  fieldName = 'targetPath'
): Promise<{ absolutePath: string; relativePath: string }> {
  const validated = validateRelativeWorkspacePath(relativeTarget, fieldName)
  const resolvedWorkspace = resolve(workspaceRoot)
  const workspaceInfo = await stat(resolvedWorkspace).catch(() => null)
  if (!workspaceInfo?.isDirectory()) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Task workspace directory does not exist on this host.'
    )
  }
  const candidate = resolve(resolvedWorkspace, validated)
  const contained = await assertContainedPath(resolvedWorkspace, candidate, {
    label: fieldName
  })
  return {
    absolutePath: contained,
    relativePath: relative(resolvedWorkspace, contained).split(sep).join('/')
  }
}

export function capGateLogContent(
  content: string,
  maxBytes = MAX_GATE_LOG_BYTES
): { text: string; truncated: boolean } {
  const budget = Math.max(256, Math.floor(maxBytes))
  const totalBytes = Buffer.byteLength(content, 'utf8')
  if (totalBytes <= budget) {
    return { text: content, truncated: false }
  }
  const raw = Buffer.from(content, 'utf8')
  const markerReserve = 96
  const usable = Math.max(64, budget - markerReserve)
  const headBytes = Math.floor(usable * 0.25)
  const tailBytes = usable - headBytes
  const omitted = Math.max(0, totalBytes - headBytes - tailBytes)
  const head = raw.subarray(0, headBytes).toString('utf8')
  const tail = raw.subarray(raw.length - tailBytes).toString('utf8')
  const marker = `\n\n... [truncated ${omitted} bytes; cap ${budget} bytes] ...\n\n`
  return { text: `${head}${marker}${tail}`, truncated: true }
}

export async function writeAgendaGateLog(
  input: WriteAgendaGateLogInput
): Promise<AgendaArtifactLocation> {
  const root = resolveAgendaArtifactsRoot(input.artifactBaseDir)
  const groupSeg = encodeSafeSegment(input.groupId, 'groupId')
  const planSeg = encodeSafeSegment(input.planId, 'planId')
  const itemSeg = encodeSafeSegment(input.itemId, 'itemId')
  const gateSeg = encodeSafeSegment(input.gateId, 'gateId')
  const attempt = Math.max(1, Math.floor(input.attempt))
  const directory = resolve(root, groupSeg, planSeg)
  await assertContainedPath(root, directory, { label: 'agenda artifact directory' })
  await mkdir(directory, { recursive: true })
  const fileName = `${itemSeg}-${gateSeg}-attempt-${attempt}.log`
  const filePath = await assertContainedPath(root, join(directory, fileName), {
    label: 'agenda gate log'
  })
  const capped = capGateLogContent(input.content, input.maxBytes ?? MAX_GATE_LOG_BYTES)
  await writeFile(filePath, capped.text, 'utf8')
  return {
    absolutePath: filePath,
    relativePath: relative(root, filePath).split(sep).join('/'),
    bytesWritten: Buffer.byteLength(capped.text, 'utf8'),
    truncated: capped.truncated
  }
}

export async function readAgendaArtifactLog(
  relativeArtifactPath: string,
  options: { artifactBaseDir?: string } = {}
): Promise<string> {
  const validated = validateRelativeWorkspacePath(relativeArtifactPath, 'logArtifactPath')
  const root = resolveAgendaArtifactsRoot(options.artifactBaseDir)
  const contained = await assertContainedPath(root, resolve(root, validated), {
    label: 'logArtifactPath'
  })
  return readFile(contained, 'utf8')
}

export function resolveAgendaArtifactAbsolutePath(
  relativeArtifactPath: string,
  artifactBaseDir?: string
): string {
  const validated = validateRelativeWorkspacePath(relativeArtifactPath, 'logArtifactPath')
  const root = resolveAgendaArtifactsRoot(artifactBaseDir)
  const candidate = resolve(root, validated)
  if (!isWithinResolvedRoot(root, candidate, false)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Artifact path escapes the agenda artifacts directory.'
    )
  }
  return candidate
}
