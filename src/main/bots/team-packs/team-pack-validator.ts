import { stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  TEAM_PACK_MANIFEST_FILE,
  TeamPackManifestSchema,
  findForbiddenMemoryKeys,
  hasForbiddenMemoryPath,
  type TeamPackEvalCase,
  type TeamPackGatePreset,
  type TeamPackManifest
} from '../../../shared/bots/team-pack-schema'
import {
  OrcaDiagnosticError,
  type OrcaDiagnosticPayload
} from '../../../shared/errors/orca-diagnostic-error'
import {
  loadAndValidatePackEvals,
  loadAndValidatePackGates
} from './team-pack-gates-evals-validation'
import {
  formatTeamPackZodIssue,
  loadAndValidatePackRoles,
  pushTeamPackTextFindings,
  readContainedTeamPackUtf8,
  validateRoleReferencesAndCycles,
  type LoadedTeamPackRole,
  type TeamPackValidationIssue
} from './team-pack-role-graph-validation'
import {
  assertTeamPackContainedPath,
  isDisallowedPackExecutable,
  parseSafeTeamPackYaml,
  walkContainedTeamPackTree
} from './team-pack-security-scan'

export type { LoadedTeamPackRole, TeamPackValidationIssue }

export type ValidTeamPack = {
  ok: true
  packDir: string
  manifest: TeamPackManifest
  roles: readonly LoadedTeamPackRole[]
  gates: readonly TeamPackGatePreset[]
  evals: readonly TeamPackEvalCase[]
  warnings: readonly string[]
}

export type InvalidTeamPack = {
  ok: false
  packDir: string
  issues: readonly TeamPackValidationIssue[]
  primaryError: OrcaDiagnosticPayload
}

export type TeamPackValidationResult = ValidTeamPack | InvalidTeamPack

function buildInvalidResult(packDir: string, issues: TeamPackValidationIssue[]): InvalidTeamPack {
  const primary = issues[0] ?? {
    code: 'E_AGENDA_INVALID' as const,
    file: TEAM_PACK_MANIFEST_FILE,
    message: 'Team pack validation failed.'
  }
  const remediation =
    primary.code === 'E_WORKSPACE_BOUNDARY'
      ? 'Remove escaping paths, symlinks, or personal host paths so all pack files stay self-contained.'
      : primary.code === 'E_AGENDA_CYCLE'
        ? 'Break circular preferDifferentProviderFrom references between roles in team.yaml.'
        : 'Fix the schema, secret, or zero-memory violation in .orca-team/ and run `orca team validate` again.'
  return {
    ok: false,
    packDir,
    issues,
    primaryError: {
      code: primary.code,
      message: primary.message,
      remediation,
      details: {
        file: primary.file,
        issueCount: issues.length
      }
    }
  }
}

/** Validates an `.orca-team/` directory for containment, zero memory, secret hygiene, and schema integrity. */
export async function validateTeamPackDirectory(
  packDirInput: string
): Promise<TeamPackValidationResult> {
  const packDir = resolve(packDirInput)
  const issues: TeamPackValidationIssue[] = []
  const warnings: string[] = []

  const rootStat = await stat(packDir).catch(() => null)
  if (!rootStat?.isDirectory()) {
    return buildInvalidResult(packDir, [
      {
        code: 'E_WORKSPACE_BOUNDARY',
        file: TEAM_PACK_MANIFEST_FILE,
        message: `Team pack directory does not exist: ${packDir}`
      }
    ])
  }

  let treeFiles: Awaited<ReturnType<typeof walkContainedTeamPackTree>>
  try {
    treeFiles = await walkContainedTeamPackTree(packDir)
  } catch (error) {
    if (error instanceof OrcaDiagnosticError) {
      return buildInvalidResult(packDir, [{ code: error.code, file: '.', message: error.message }])
    }
    throw error
  }

  for (const entry of treeFiles) {
    if (hasForbiddenMemoryPath(entry.relativePath)) {
      issues.push({
        code: 'E_AGENDA_INVALID',
        file: entry.relativePath,
        message: `Forbidden Bot memory path "${entry.relativePath}" is not permitted in a team pack.`
      })
    }
    if (entry.kind === 'file' && isDisallowedPackExecutable(entry.relativePath)) {
      issues.push({
        code: 'E_WORKSPACE_BOUNDARY',
        file: entry.relativePath,
        message: `Executable script "${entry.relativePath}" is not permitted inside a team pack.`
      })
    }
  }

  let manifestRaw: string
  try {
    manifestRaw = (await readContainedTeamPackUtf8(packDir, TEAM_PACK_MANIFEST_FILE, 'manifest'))
      .content
  } catch (error) {
    const code = error instanceof OrcaDiagnosticError ? error.code : 'E_AGENDA_INVALID'
    const message =
      error instanceof OrcaDiagnosticError
        ? error.message
        : `Missing required ${TEAM_PACK_MANIFEST_FILE} in team pack.`
    issues.push({ code, file: TEAM_PACK_MANIFEST_FILE, message })
    return buildInvalidResult(packDir, issues)
  }

  pushTeamPackTextFindings(issues, TEAM_PACK_MANIFEST_FILE, manifestRaw)
  let rawManifestObj: Record<string, unknown>
  try {
    rawManifestObj = parseSafeTeamPackYaml(manifestRaw, TEAM_PACK_MANIFEST_FILE)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid team.yaml.'
    issues.push({ code: 'E_AGENDA_INVALID', file: TEAM_PACK_MANIFEST_FILE, message })
    return buildInvalidResult(packDir, issues)
  }

  for (const memoryKey of findForbiddenMemoryKeys(rawManifestObj)) {
    issues.push({
      code: 'E_AGENDA_INVALID',
      file: TEAM_PACK_MANIFEST_FILE,
      message: `Manifest declares forbidden Bot memory key "${memoryKey}".`
    })
  }

  const parsedManifest = TeamPackManifestSchema.safeParse(rawManifestObj)
  if (!parsedManifest.success) {
    issues.push(formatTeamPackZodIssue(TEAM_PACK_MANIFEST_FILE, parsedManifest.error))
    return buildInvalidResult(packDir, issues)
  }
  const manifest = parsedManifest.data

  validateRoleReferencesAndCycles(manifest.roles, manifest.leadRole, issues)
  const roleIdSet = new Set(manifest.roles.map((role) => role.id))
  const loadedRoles = await loadAndValidatePackRoles(packDir, manifest.roles, issues)
  const gates = await loadAndValidatePackGates(packDir, manifest, treeFiles, roleIdSet, issues)
  const evals = await loadAndValidatePackEvals(packDir, manifest, treeFiles, issues)

  if (manifest.panelsDir) {
    try {
      await assertTeamPackContainedPath(packDir, manifest.panelsDir, 'panelsDir')
      warnings.push(
        `Declarative panels under "${manifest.panelsDir}" require separate explicit plugin authorization before activation.`
      )
    } catch (error) {
      if (error instanceof OrcaDiagnosticError) {
        issues.push({ code: error.code, file: manifest.panelsDir, message: error.message })
      } else {
        throw error
      }
    }
  }

  if (issues.length > 0) {
    return buildInvalidResult(packDir, issues)
  }

  return {
    ok: true,
    packDir,
    manifest,
    roles: loadedRoles,
    gates,
    evals,
    warnings
  }
}

export async function assertValidTeamPackDirectory(packDir: string): Promise<ValidTeamPack> {
  const result = await validateTeamPackDirectory(packDir)
  if (!result.ok) {
    throw OrcaDiagnosticError.fromPayload(result.primaryError)
  }
  return result
}
