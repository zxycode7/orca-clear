import { readFile } from 'node:fs/promises'
import {
  getBuiltinTeamPreset,
  renderTeamPresetSlotSoul,
  resolveTeamPresetLocale
} from '../../shared/bots/builtin-team-presets'
import {
  TeamEvalMatrixSchema,
  type TeamEvalMatrix
} from '../../shared/bots/team-pack-rpc-contracts'
import { TEAM_PACK_DIR_NAME } from '../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import type { ExportTeamPackInput } from '../../main/bots/team-packs/team-pack-exporter'
import { assertValidTeamPackDirectory } from '../../main/bots/team-packs/team-pack-validator'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import { getOptionalStringFlag } from '../arguments/flags'

export function resolveTeamPackPathFlag(flags: Map<string, string | boolean>, cwd: string): string {
  const packFlag = getOptionalStringFlag(flags, 'pack') ?? TEAM_PACK_DIR_NAME
  return resolveCallerFilePath(packFlag, cwd)
}

export function parseApproveHashFlags(entries: readonly string[]): Record<string, string> {
  const hashes: Record<string, string> = {}
  for (const raw of entries) {
    const eq = raw.indexOf('=')
    if (eq <= 0 || eq === raw.length - 1) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Invalid --approve-hash "${raw}". Expected <gateId>=<sha256:...>.`
      )
    }
    const gateId = raw.slice(0, eq).trim()
    const hash = raw.slice(eq + 1).trim()
    hashes[gateId] = hash
  }
  return hashes
}

export async function readEvalMatrixFlag(
  flags: Map<string, string | boolean>,
  cwd: string
): Promise<TeamEvalMatrix | undefined> {
  const matrixFlag = getOptionalStringFlag(flags, 'matrix')
  if (!matrixFlag) {
    return undefined
  }
  const matrixPath = resolveCallerFilePath(matrixFlag, cwd)
  const rawText = await readFile(matrixPath, 'utf8').catch(() => {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Could not read matrix file "${matrixFlag}".`)
  })
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(rawText)
  } catch {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Matrix file "${matrixFlag}" is not valid JSON.`
    )
  }
  const parsed = TeamEvalMatrixSchema.safeParse(parsedJson)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Invalid matrix config: ${first?.message ?? 'schema validation failed'}`
    )
  }
  return parsed.data
}

export async function buildTeamExportInput(
  flags: Map<string, string | boolean>,
  cwd: string
): Promise<ExportTeamPackInput> {
  const presetId = getOptionalStringFlag(flags, 'preset')
  const idOverride = getOptionalStringFlag(flags, 'id')
  const nameOverride = getOptionalStringFlag(flags, 'name')
  const versionOverride = getOptionalStringFlag(flags, 'version')
  const licenseOverride = getOptionalStringFlag(flags, 'license')

  if (presetId) {
    const preset = getBuiltinTeamPreset(presetId)
    if (!preset) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Unknown builtin team preset "${presetId}".`
      )
    }
    const locale = resolveTeamPresetLocale(getOptionalStringFlag(flags, 'locale') ?? 'en')
    const leadSlot = preset.slots.find((slot) => slot.isLead) ?? preset.slots[0]
    return {
      id: idOverride ?? preset.id,
      name: nameOverride ?? preset.name[locale],
      version: versionOverride ?? '1.0.0',
      license: licenseOverride ?? 'MIT',
      description: preset.description[locale],
      leadRole: leadSlot.slotId,
      roles: preset.slots.map((slot) => ({
        id: slot.slotId,
        name: slot.defaultName[locale],
        soulMarkdown: renderTeamPresetSlotSoul(slot, locale),
        readOnly: slot.readOnly,
        preferredCapabilities: [...slot.preferredCapabilities],
        ...(slot.preferDifferentProviderFrom
          ? { preferDifferentProviderFrom: slot.preferDifferentProviderFrom }
          : {}),
        description: slot.roleSummary[locale]
      }))
    }
  }

  const sourcePath = resolveTeamPackPathFlag(flags, cwd)
  const validated = await assertValidTeamPackDirectory(sourcePath)
  return {
    id: idOverride ?? validated.manifest.id,
    name: nameOverride ?? validated.manifest.name,
    version: versionOverride ?? validated.manifest.version,
    license: licenseOverride ?? validated.manifest.license,
    description: validated.manifest.description,
    leadRole: validated.manifest.leadRole,
    defaultAgent: validated.manifest.defaultAgent,
    roles: validated.roles.map(({ role, soulMarkdown }) => ({
      id: role.id,
      name: role.name,
      soulMarkdown,
      readOnly: role.readOnly,
      preferredCapabilities: role.preferredCapabilities,
      preferDifferentProviderFrom: role.preferDifferentProviderFrom,
      adversarialLens: role.adversarialLens,
      allowedTools: role.allowedTools,
      description: role.description
    })),
    gates: validated.gates,
    evals: validated.evals
  }
}
