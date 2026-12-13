import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import {
  TEAM_PACK_ARCHIVE_EXTENSION,
  TEAM_PACK_DIR_NAME
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  assertTeamPackContainedPath,
  isDisallowedPackExecutable,
  validateTeamPackRelativePath,
  walkContainedTeamPackTree
} from './team-pack-security-scan'

const MAX_ARCHIVE_FILES = 256
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 10 * 1024 * 1024

export type ExtractedTeamPackArchive = {
  packDir: string
  files: string[]
  cleanup: () => Promise<void>
}

export function isTeamPackArchivePath(filePath: string): boolean {
  const lower = filePath.toLowerCase()
  return lower.endsWith(TEAM_PACK_ARCHIVE_EXTENSION) || lower.endsWith('.zip')
}

async function zipEntriesAsync(files: Record<string, Uint8Array>): Promise<Uint8Array> {
  const { zip } = await import('fflate')
  return new Promise<Uint8Array>((resolveZip, rejectZip) => {
    zip(files, { level: 6 }, (error, data) => {
      if (error) {
        rejectZip(error)
        return
      }
      resolveZip(data)
    })
  })
}

async function unzipBytesAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array>> {
  const { unzip } = await import('fflate')
  return new Promise<Record<string, Uint8Array>>((resolveUnzip, rejectUnzip) => {
    unzip(bytes, (error, data) => {
      if (error) {
        rejectUnzip(error)
        return
      }
      resolveUnzip(data)
    })
  })
}

export async function packTeamPackDirectoryToZip(
  sourceDir: string,
  archivePathInput: string
): Promise<{ archivePath: string; bytesWritten: number; files: string[] }> {
  const archivePath = resolve(archivePathInput)
  const tree = await walkContainedTeamPackTree(sourceDir)
  const fileEntries = tree.filter((entry) => entry.kind === 'file')
  const archiveMap: Record<string, Uint8Array> = {}
  const relativeFiles: string[] = []

  for (const entry of fileEntries) {
    const bytes = await readFile(entry.absolutePath)
    archiveMap[`${TEAM_PACK_DIR_NAME}/${entry.relativePath}`] = new Uint8Array(bytes)
    relativeFiles.push(entry.relativePath)
  }

  const compressed = await zipEntriesAsync(archiveMap)
  await mkdir(dirname(archivePath), { recursive: true })
  await writeFile(archivePath, compressed)
  return {
    archivePath,
    bytesWritten: compressed.byteLength,
    files: relativeFiles
  }
}

export async function extractTeamPackZipToTempDir(
  archivePathInput: string
): Promise<ExtractedTeamPackArchive> {
  const archivePath = resolve(archivePathInput)
  const rawBytes = await readFile(archivePath).catch(() => {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Could not read team pack archive: ${archivePath}`
    )
  })

  let rawEntries: Record<string, Uint8Array>
  try {
    rawEntries = await unzipBytesAsync(new Uint8Array(rawBytes))
  } catch {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Archive "${archivePath}" is not a valid ZIP file.`
    )
  }

  const nonDirEntries = Object.entries(rawEntries).filter(([name]) => !name.endsWith('/'))
  if (nonDirEntries.length === 0) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Team pack archive is empty.')
  }
  if (nonDirEntries.length > MAX_ARCHIVE_FILES) {
    throw new OrcaDiagnosticError(
      'E_BUDGET_EXCEEDED',
      `Team pack archive exceeds maximum file count (${MAX_ARCHIVE_FILES}).`
    )
  }

  const prefix = `${TEAM_PACK_DIR_NAME}/`
  const allPrefixed = nonDirEntries.every(([name]) => name.replaceAll('\\', '/').startsWith(prefix))

  let totalBytes = 0
  const validatedEntries: { relativePath: string; bytes: Uint8Array }[] = []
  for (const [rawName, bytes] of nonDirEntries) {
    const normalized = rawName.replaceAll('\\', '/')
    const stripped = allPrefixed ? normalized.slice(prefix.length) : normalized
    const relativePath = validateTeamPackRelativePath(stripped, `archive entry "${rawName}"`)
    if (isDisallowedPackExecutable(relativePath)) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_BOUNDARY',
        `Executable script "${relativePath}" is not permitted inside a team pack archive.`
      )
    }
    totalBytes += bytes.byteLength
    if (totalBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
      throw new OrcaDiagnosticError(
        'E_BUDGET_EXCEEDED',
        `Team pack archive exceeds maximum uncompressed size (${MAX_ARCHIVE_UNCOMPRESSED_BYTES} bytes).`
      )
    }
    validatedEntries.push({ relativePath, bytes })
  }

  const tempRoot = await mkdtemp(join(tmpdir(), 'orca-team-pack-'))
  const cleanup = async (): Promise<void> => {
    await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined)
  }

  try {
    for (const entry of validatedEntries) {
      const target = await assertTeamPackContainedPath(
        tempRoot,
        entry.relativePath,
        'archive entry'
      )
      await mkdir(dirname(target.absolutePath), { recursive: true })
      await writeFile(target.absolutePath, entry.bytes)
    }
    return {
      packDir: tempRoot,
      files: validatedEntries.map((entry) => entry.relativePath).sort(),
      cleanup
    }
  } catch (error) {
    await cleanup()
    throw error
  }
}
