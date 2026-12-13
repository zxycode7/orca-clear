import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { stringify as stringifyYaml } from 'yaml'
import type { BotAgent } from '../../../shared/bot-types'
import {
  TEAM_PACK_EVALS_DIR,
  TEAM_PACK_GATES_FILE,
  TEAM_PACK_MANIFEST_FILE,
  TEAM_PACK_ROLES_DIR,
  type TeamPackEvalCase,
  type TeamPackGatePreset,
  type TeamPackManifest,
  type TeamPackRole
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import { packTeamPackDirectoryToZip } from './team-pack-archive'
import { assertTeamPackContainedPath, sanitizeTeamPackExportText } from './team-pack-security-scan'
import { assertValidTeamPackDirectory } from './team-pack-validator'

export type ExportTeamPackRoleInput = {
  id: string
  name?: string
  soulMarkdown: string
  readOnly?: boolean
  preferredCapabilities?: TeamPackRole['preferredCapabilities']
  preferDifferentProviderFrom?: string
  adversarialLens?: string
  allowedTools?: readonly string[]
  description?: string
}

export type ExportTeamPackInput = {
  id: string
  name: string
  version?: string
  license?: string
  description?: string
  leadRole: string
  defaultAgent?: BotAgent
  roles: readonly ExportTeamPackRoleInput[]
  gates?: readonly TeamPackGatePreset[]
  evals?: readonly TeamPackEvalCase[]
}

export type ExportTeamPackDirectoryResult = {
  ok: true
  outputDir: string
  files: readonly string[]
  manifest: TeamPackManifest
  gateCount: number
  evalCount: number
  strippedSummary: readonly string[]
}

export type ExportTeamPackArchiveResult = {
  ok: true
  archivePath: string
  bytesWritten: number
  files: readonly string[]
  manifest: TeamPackManifest
  gateCount: number
  evalCount: number
  strippedSummary: readonly string[]
}

const PRIVATE_INPUT_FIELD_CATEGORIES: Readonly<Record<string, string>> = {
  memory: 'bot-memory',
  memoryFile: 'bot-memory',
  memoryFiles: 'bot-memory',
  longTermMemory: 'bot-memory',
  apiKey: 'credentials-or-secrets',
  token: 'credentials-or-secrets',
  credentials: 'credentials-or-secrets',
  hostId: 'host-identifiers',
  machineId: 'host-identifiers',
  workspacePath: 'personal-host-paths',
  homeDir: 'personal-host-paths',
  chatHistory: 'chat-logs',
  messages: 'chat-logs',
  slack: 'connector-bindings',
  linear: 'connector-bindings',
  github: 'connector-bindings'
}

function noteStrippedInputFields(record: unknown, stripped: Set<string>): void {
  if (!record || typeof record !== 'object') {
    return
  }
  for (const key of Object.keys(record)) {
    const category = PRIVATE_INPUT_FIELD_CATEGORIES[key]
    if (category) {
      stripped.add(category)
    }
  }
}

function sanitizeOptionalField(
  value: string | undefined,
  stripped: Set<string>
): string | undefined {
  if (!value) {
    return undefined
  }
  const result = sanitizeTeamPackExportText(value)
  for (const cat of result.strippedCategories) {
    stripped.add(cat)
  }
  return result.text.trim() || undefined
}

function buildSanitizedPackFiles(input: ExportTeamPackInput): {
  files: { relativePath: string; content: string }[]
  strippedSummary: string[]
} {
  const stripped = new Set<string>()
  noteStrippedInputFields(input, stripped)

  if (input.roles.length === 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Team pack export requires at least one role.'
    )
  }

  const sanitizedRoles: TeamPackRole[] = []
  const files: { relativePath: string; content: string }[] = []

  for (const roleInput of input.roles) {
    noteStrippedInputFields(roleInput, stripped)
    const roleFile = `${TEAM_PACK_ROLES_DIR}/${roleInput.id}.md`
    const soulSanitized = sanitizeTeamPackExportText(roleInput.soulMarkdown)
    for (const cat of soulSanitized.strippedCategories) {
      stripped.add(cat)
    }
    const cleanName = sanitizeOptionalField(roleInput.name, stripped)
    const cleanDescription = sanitizeOptionalField(roleInput.description, stripped)

    sanitizedRoles.push({
      id: roleInput.id,
      ...(cleanName ? { name: cleanName } : {}),
      file: roleFile,
      readOnly: roleInput.readOnly ?? false,
      preferredCapabilities: [...(roleInput.preferredCapabilities ?? [])],
      ...(roleInput.preferDifferentProviderFrom
        ? { preferDifferentProviderFrom: roleInput.preferDifferentProviderFrom }
        : {}),
      ...(roleInput.adversarialLens ? { adversarialLens: roleInput.adversarialLens } : {}),
      ...(roleInput.allowedTools?.length ? { allowedTools: [...roleInput.allowedTools] } : {}),
      ...(cleanDescription ? { description: cleanDescription } : {})
    })
    files.push({
      relativePath: roleFile,
      content: `${soulSanitized.text.trimEnd()}\n`
    })
  }

  const gates = (input.gates ?? []).map((gate) => {
    noteStrippedInputFields(gate, stripped)
    const cleanLabel = sanitizeOptionalField(gate.label, stripped) ?? gate.id
    return {
      id: gate.id,
      kind: gate.kind,
      label: cleanLabel,
      ...(gate.command ? { command: gate.command } : {}),
      ...(gate.targetPath ? { targetPath: gate.targetPath } : {}),
      ...(gate.schemaPath ? { schemaPath: gate.schemaPath } : {}),
      timeoutMs: gate.timeoutMs ?? 120_000,
      required: gate.required ?? true,
      ...(gate.workingDir ? { workingDir: gate.workingDir } : {}),
      ...(gate.appliesToRoles?.length ? { appliesToRoles: [...gate.appliesToRoles] } : {})
    }
  })

  const evals = (input.evals ?? []).map((evalCase) => {
    noteStrippedInputFields(evalCase, stripped)
    const cleanTitle = sanitizeOptionalField(evalCase.title, stripped) ?? evalCase.id
    const cleanPrompt = sanitizeOptionalField(evalCase.prompt, stripped) ?? ''
    return {
      id: evalCase.id,
      title: cleanTitle,
      prompt: cleanPrompt,
      ...(evalCase.baseRef ? { baseRef: evalCase.baseRef } : {}),
      maxTurns: evalCase.maxTurns ?? 12,
      maxDurationMs: evalCase.maxDurationMs ?? 300_000,
      gates: evalCase.gates.map((gate) => ({
        ...(gate.id ? { id: gate.id } : {}),
        kind: gate.kind,
        label: sanitizeOptionalField(gate.label, stripped) ?? gate.kind,
        ...(gate.command ? { command: gate.command } : {}),
        ...(gate.targetPath ? { targetPath: gate.targetPath } : {}),
        ...(gate.schemaPath ? { schemaPath: gate.schemaPath } : {}),
        timeoutMs: gate.timeoutMs ?? 120_000,
        required: gate.required ?? true
      }))
    }
  })

  const cleanPackName = sanitizeOptionalField(input.name, stripped) ?? input.id
  const cleanPackDescription = sanitizeOptionalField(input.description, stripped)

  const manifestObj: Record<string, unknown> = {
    schemaVersion: 1,
    id: input.id,
    name: cleanPackName,
    version: input.version ?? '1.0.0',
    license: input.license ?? 'MIT',
    ...(cleanPackDescription ? { description: cleanPackDescription } : {}),
    leadRole: input.leadRole,
    ...(input.defaultAgent ? { defaultAgent: input.defaultAgent } : {}),
    roles: sanitizedRoles,
    ...(gates.length > 0 ? { gatePresetsFile: TEAM_PACK_GATES_FILE } : {}),
    ...(evals.length > 0 ? { evalsDir: TEAM_PACK_EVALS_DIR } : {})
  }

  files.unshift({
    relativePath: TEAM_PACK_MANIFEST_FILE,
    content: stringifyYaml(manifestObj)
  })

  if (gates.length > 0) {
    files.push({
      relativePath: TEAM_PACK_GATES_FILE,
      content: stringifyYaml({ schemaVersion: 1, gates })
    })
  }

  for (const evalCase of evals) {
    files.push({
      relativePath: `${TEAM_PACK_EVALS_DIR}/${evalCase.id}.yaml`,
      content: stringifyYaml(evalCase)
    })
  }

  return { files, strippedSummary: [...stripped].sort() }
}

/** Exports a clean pure-text `.orca-team/` directory with private data stripped and zero Bot memory. */
export async function exportTeamPackToDirectory(
  input: ExportTeamPackInput,
  outputDirInput: string
): Promise<ExportTeamPackDirectoryResult> {
  const outputDir = resolve(outputDirInput)
  const { files, strippedSummary } = buildSanitizedPackFiles(input)

  await mkdir(outputDir, { recursive: true })
  const writtenRelativePaths: string[] = []
  for (const entry of files) {
    const scoped = await assertTeamPackContainedPath(outputDir, entry.relativePath, 'export target')
    await mkdir(dirname(scoped.absolutePath), { recursive: true })
    await writeFile(scoped.absolutePath, entry.content, 'utf8')
    writtenRelativePaths.push(scoped.relativePath)
  }

  const validated = await assertValidTeamPackDirectory(outputDir)
  return {
    ok: true,
    outputDir,
    files: writtenRelativePaths.sort(),
    manifest: validated.manifest,
    gateCount: validated.gates.length,
    evalCount: validated.evals.length,
    strippedSummary
  }
}

/** Exports a validated, zero-memory `.orca-team.zip` archive via an isolated staging directory. */
export async function exportTeamPackArchive(
  input: ExportTeamPackInput,
  archivePathInput: string
): Promise<ExportTeamPackArchiveResult> {
  const stagingDir = await mkdtemp(join(tmpdir(), 'orca-team-export-'))
  try {
    const exported = await exportTeamPackToDirectory(input, stagingDir)
    const packed = await packTeamPackDirectoryToZip(stagingDir, archivePathInput)
    return {
      ok: true,
      archivePath: packed.archivePath,
      bytesWritten: packed.bytesWritten,
      files: packed.files,
      manifest: exported.manifest,
      gateCount: exported.gateCount,
      evalCount: exported.evalCount,
      strippedSummary: exported.strippedSummary
    }
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined)
  }
}
