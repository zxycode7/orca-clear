import { validateVerificationGates } from '../../../shared/bots/project-agenda-gate-validation'
import {
  TEAM_PACK_EVALS_DIR,
  TEAM_PACK_GATES_FILE,
  TeamPackEvalCaseSchema,
  TeamPackGatesFileSchema,
  findForbiddenMemoryKeys,
  type TeamPackEvalCase,
  type TeamPackGatePreset,
  type TeamPackManifest
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  formatTeamPackZodIssue,
  pushTeamPackTextFindings,
  readContainedTeamPackUtf8,
  type TeamPackValidationIssue
} from './team-pack-role-graph-validation'
import {
  assertTeamPackContainedPath,
  parseSafeTeamPackYaml,
  type ContainedTreeEntry
} from './team-pack-security-scan'

export async function loadAndValidatePackGates(
  packDir: string,
  manifest: TeamPackManifest,
  treeFiles: readonly ContainedTreeEntry[],
  roleIdSet: ReadonlySet<string>,
  issues: TeamPackValidationIssue[]
): Promise<TeamPackGatePreset[]> {
  const gatesFile = manifest.gatePresetsFile ?? TEAM_PACK_GATES_FILE
  const hasExplicitGates = manifest.gatePresetsFile !== undefined
  const gatesPresent = treeFiles.some(
    (entry) => entry.kind === 'file' && entry.relativePath === gatesFile.replaceAll('\\', '/')
  )
  if (!hasExplicitGates && !gatesPresent) {
    return []
  }

  try {
    const { content, relativePath } = await readContainedTeamPackUtf8(
      packDir,
      gatesFile,
      'gatePresetsFile'
    )
    pushTeamPackTextFindings(issues, relativePath, content)
    const rawGates = parseSafeTeamPackYaml(content, relativePath)
    for (const memoryKey of findForbiddenMemoryKeys(rawGates)) {
      issues.push({
        code: 'E_AGENDA_INVALID',
        file: relativePath,
        message: `Gate presets declare forbidden Bot memory key "${memoryKey}".`
      })
    }
    const parsedGates = TeamPackGatesFileSchema.safeParse(rawGates)
    if (!parsedGates.success) {
      issues.push(formatTeamPackZodIssue(relativePath, parsedGates.error))
      return []
    }
    const gates = parsedGates.data.gates
    try {
      validateVerificationGates(gates, relativePath)
    } catch (error) {
      if (error instanceof OrcaDiagnosticError) {
        issues.push({ code: error.code, file: relativePath, message: error.message })
      } else {
        throw error
      }
    }
    for (const gate of gates) {
      for (const roleRef of gate.appliesToRoles ?? []) {
        if (!roleIdSet.has(roleRef)) {
          issues.push({
            code: 'E_AGENDA_INVALID',
            file: relativePath,
            message: `Gate "${gate.id}" references unknown role "${roleRef}".`
          })
        }
      }
    }
    return gates
  } catch (error) {
    const code = error instanceof OrcaDiagnosticError ? error.code : 'E_AGENDA_INVALID'
    const message =
      error instanceof OrcaDiagnosticError
        ? error.message
        : `Declared gatePresetsFile "${gatesFile}" could not be read.`
    issues.push({ code, file: gatesFile, message })
    return []
  }
}

export async function loadAndValidatePackEvals(
  packDir: string,
  manifest: TeamPackManifest,
  treeFiles: readonly ContainedTreeEntry[],
  issues: TeamPackValidationIssue[]
): Promise<TeamPackEvalCase[]> {
  const evalsDirRel = manifest.evalsDir ?? TEAM_PACK_EVALS_DIR
  if (manifest.evalsDir) {
    try {
      await assertTeamPackContainedPath(packDir, manifest.evalsDir, 'evalsDir')
    } catch (error) {
      if (error instanceof OrcaDiagnosticError) {
        issues.push({ code: error.code, file: manifest.evalsDir, message: error.message })
        return []
      }
      throw error
    }
  }

  const normalizedPrefix = `${evalsDirRel.replaceAll('\\', '/')}/`
  const evalFiles = treeFiles.filter(
    (entry) =>
      entry.kind === 'file' &&
      entry.relativePath.startsWith(normalizedPrefix) &&
      /\.ya?ml$/i.test(entry.relativePath)
  )

  const evals: TeamPackEvalCase[] = []
  const seenEvalIds = new Set<string>()
  for (const evalEntry of evalFiles) {
    try {
      const { content, relativePath } = await readContainedTeamPackUtf8(
        packDir,
        evalEntry.relativePath,
        `eval "${evalEntry.relativePath}"`
      )
      pushTeamPackTextFindings(issues, relativePath, content)
      const rawEval = parseSafeTeamPackYaml(content, relativePath)
      for (const memoryKey of findForbiddenMemoryKeys(rawEval)) {
        issues.push({
          code: 'E_AGENDA_INVALID',
          file: relativePath,
          message: `Eval case declares forbidden Bot memory key "${memoryKey}".`
        })
      }
      const parsedEval = TeamPackEvalCaseSchema.safeParse(rawEval)
      if (!parsedEval.success) {
        issues.push(formatTeamPackZodIssue(relativePath, parsedEval.error))
        continue
      }
      if (seenEvalIds.has(parsedEval.data.id)) {
        issues.push({
          code: 'E_AGENDA_INVALID',
          file: relativePath,
          message: `Duplicate eval case id "${parsedEval.data.id}".`
        })
        continue
      }
      seenEvalIds.add(parsedEval.data.id)
      const normalizedGates = parsedEval.data.gates.map((gate, index) => ({
        ...gate,
        id: gate.id ?? `gate-${index + 1}`
      }))
      try {
        validateVerificationGates(normalizedGates, `eval "${parsedEval.data.id}"`)
      } catch (error) {
        if (error instanceof OrcaDiagnosticError) {
          issues.push({ code: error.code, file: relativePath, message: error.message })
        } else {
          throw error
        }
      }
      evals.push(parsedEval.data)
    } catch (error) {
      const code = error instanceof OrcaDiagnosticError ? error.code : 'E_AGENDA_INVALID'
      const message =
        error instanceof OrcaDiagnosticError
          ? error.message
          : `Eval case "${evalEntry.relativePath}" could not be read.`
      issues.push({ code, file: evalEntry.relativePath, message })
    }
  }
  return evals
}
