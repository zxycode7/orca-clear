import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils'
import * as z from 'zod'
import { BOT_AGENTS } from '../bot-types'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { TeamPresetSlot } from './builtin-team-preset-types'
import { AgentCapabilityTagSchema } from './local-agent-probe'

export const TEAM_PACK_DIR_NAME = '.orca-team'
export const TEAM_PACK_MANIFEST_FILE = 'team.yaml'
export const TEAM_PACK_GATES_FILE = 'gates.yaml'
export const TEAM_PACK_ROLES_DIR = 'roles'
export const TEAM_PACK_EVALS_DIR = 'evals'
export const TEAM_PACK_PANELS_DIR = 'panels'
export const TEAM_PACK_ARCHIVE_EXTENSION = '.orca-team.zip'

export const TEAM_PACK_ADVERSARIAL_LENSES = [
  'architecture-correctness',
  'security-and-boundary',
  'performance-and-reliability',
  'product-and-ux',
  'test-completeness'
] as const

export const FORBIDDEN_TEAM_PACK_MEMORY_KEYS: ReadonlySet<string> = new Set([
  'memory',
  'memoryfile',
  'memoryfiles',
  'memorypath',
  'memorydir',
  'memorystore',
  'memoryinjection',
  'longtermmemory',
  'botmemory',
  'crossroommemory',
  'vectormemory',
  'sharedmemory',
  'persistentmemory'
])

const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/
const APPROVAL_HASH_PREFIX = 'sha256:'
const APPROVAL_HASH_PATTERN = /^sha256:[0-9a-f]{64}$/
const GATE_HASH_DOMAIN_SEPARATOR = 'orca-team-gate-v1\0'
const MEMORY_PATH_SEGMENT_PATTERN = /^(?:memory|bot-memory|long-term-memory|\.orca-memory)$/i
const MEMORY_FILE_NAME_PATTERN =
  /^(?:memory\.md|memory\.ya?ml|memory\.json|memory\.(?:db|sqlite3?)|.*\.memory\.md|bot-memory\..+)$/i

function normalizeKeyToken(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** Detects any forbidden bot-memory key anywhere inside an untrusted object graph. */
export function findForbiddenMemoryKeys(value: unknown, prefix = ''): string[] {
  const hits: string[] = []
  const visit = (node: unknown, path: string, depth: number): void => {
    if (depth > 16 || node === null || typeof node !== 'object') {
      return
    }
    if (Array.isArray(node)) {
      for (let index = 0; index < node.length; index += 1) {
        visit(node[index], `${path}[${index}]`, depth + 1)
      }
      return
    }
    for (const [key, child] of Object.entries(node)) {
      const nextPath = path ? `${path}.${key}` : key
      if (FORBIDDEN_TEAM_PACK_MEMORY_KEYS.has(normalizeKeyToken(key))) {
        hits.push(nextPath)
      }
      visit(child, nextPath, depth + 1)
    }
  }
  visit(value, prefix, 0)
  return hits
}

export function hasForbiddenMemoryPath(relativePath: string): boolean {
  const segments = relativePath
    .replaceAll('\\', '/')
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]
    if (MEMORY_PATH_SEGMENT_PATTERN.test(segment)) {
      return true
    }
    if (index === segments.length - 1 && MEMORY_FILE_NAME_PATTERN.test(segment)) {
      return true
    }
  }
  return false
}

export const TeamPackSlugSchema = lazyZodSchema(() =>
  z.string().min(1).max(64).regex(SLUG_PATTERN, 'Must be a lowercase slug (a-z, 0-9, ., _, -).')
)

export const TeamPackRoleSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema,
      name: z.string().min(1).max(120).optional(),
      file: z.string().min(1).max(256),
      readOnly: z.boolean().default(false),
      preferredCapabilities: z.array(AgentCapabilityTagSchema).max(8).default([]),
      preferDifferentProviderFrom: TeamPackSlugSchema.optional(),
      adversarialLens: TeamPackSlugSchema.optional(),
      allowedTools: z.array(z.string().min(1).max(64)).max(32).optional(),
      description: z.string().max(400).optional()
    })
    .strict()
)

export const TeamPackGatePresetSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema,
      kind: z.enum(['command', 'file-exists', 'schema-check', 'visual-check']),
      label: z.string().min(1).max(160),
      command: z.string().min(1).max(1000).optional(),
      targetPath: z.string().min(1).max(400).optional(),
      schemaPath: z.string().min(1).max(400).optional(),
      timeoutMs: z.number().int().min(1_000).max(900_000).default(120_000),
      required: z.boolean().default(true),
      workingDir: z.enum(['task-workspace', 'sub-worktree']).optional(),
      appliesToRoles: z.array(TeamPackSlugSchema).max(16).optional()
    })
    .strict()
)

export const TeamPackGatesFileSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1).default(1),
      gates: z.array(TeamPackGatePresetSchema).max(32)
    })
    .strict()
)

export const TeamPackEvalGateSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema.optional(),
      kind: z.enum(['command', 'file-exists', 'schema-check', 'visual-check']),
      label: z.string().min(1).max(160),
      command: z.string().min(1).max(1000).optional(),
      targetPath: z.string().min(1).max(400).optional(),
      schemaPath: z.string().min(1).max(400).optional(),
      timeoutMs: z.number().int().min(1_000).max(900_000).default(120_000),
      required: z.boolean().default(true)
    })
    .strict()
)

export const TeamPackEvalCaseSchema = lazyZodSchema(() =>
  z
    .object({
      id: TeamPackSlugSchema,
      title: z.string().min(1).max(200),
      prompt: z.string().min(1).max(8000),
      baseRef: z.string().min(1).max(128).optional(),
      maxTurns: z.number().int().min(1).max(64).default(12),
      maxDurationMs: z.number().int().min(5_000).max(1_800_000).default(300_000),
      gates: z.array(TeamPackEvalGateSchema).min(1).max(16)
    })
    .strict()
)

export const TeamPackManifestSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      id: TeamPackSlugSchema,
      name: z.string().min(1).max(120),
      version: z.string().min(1).max(64),
      license: z.string().min(1).max(64).default('MIT'),
      description: z.string().max(600).optional(),
      leadRole: TeamPackSlugSchema,
      defaultAgent: z.enum(BOT_AGENTS).optional(),
      roles: z.array(TeamPackRoleSchema).min(1).max(16),
      gatePresetsFile: z.string().min(1).max(256).optional(),
      evalsDir: z.string().min(1).max(256).optional(),
      panelsDir: z.string().min(1).max(256).optional()
    })
    .strict()
)

export const GateApprovalFingerprintSchema = lazyZodSchema(() =>
  z
    .object({
      repoId: z.string().min(1).max(256),
      hostId: z.string().min(1).max(128),
      packId: TeamPackSlugSchema,
      gateId: TeamPackSlugSchema,
      commandHash: z.string().regex(APPROVAL_HASH_PATTERN),
      approvedAt: z.number().int().nonnegative()
    })
    .strict()
)

export type TeamPackRole = z.infer<typeof TeamPackRoleSchema>
export type TeamPackGatePreset = z.infer<typeof TeamPackGatePresetSchema>
export type TeamPackGatesFile = z.infer<typeof TeamPackGatesFileSchema>
export type TeamPackEvalGate = z.infer<typeof TeamPackEvalGateSchema>
export type TeamPackEvalCase = z.infer<typeof TeamPackEvalCaseSchema>
export type TeamPackManifest = z.infer<typeof TeamPackManifestSchema>
export type GateApprovalFingerprint = z.infer<typeof GateApprovalFingerprintSchema>

/** Exact UTF-8 SHA-256 fingerprint of a gate command; any single-character edit invalidates it. */
export function computeGateCommandApprovalHash(command: string): string {
  const digest = sha256(utf8ToBytes(`${GATE_HASH_DOMAIN_SEPARATOR}${command}`))
  return `${APPROVAL_HASH_PREFIX}${bytesToHex(digest)}`
}

export function isGateApprovalValid(storedHash: string, currentCommand: string): boolean {
  if (!APPROVAL_HASH_PATTERN.test(storedHash)) {
    return false
  }
  const currentHash = computeGateCommandApprovalHash(currentCommand)
  if (storedHash.length !== currentHash.length) {
    return false
  }
  let diff = 0
  for (let index = 0; index < storedHash.length; index += 1) {
    diff |= storedHash.charCodeAt(index) ^ currentHash.charCodeAt(index)
  }
  return diff === 0
}

export function gateApprovalStorageKey(repoId: string, hostId: string, gateId: string): string {
  return `${repoId}\0${hostId}\0${gateId}`
}

/** Projects `.orca-team` roles into C1 `TeamPresetSlot`s so slot binding stays single-sourced. */
export function teamPackRolesToPresetSlots(manifest: TeamPackManifest): TeamPresetSlot[] {
  return manifest.roles.map((role) => {
    const label = role.name ?? role.id
    const summary = role.description ?? label
    const prefix = `teamPack.${manifest.id}.roles.${role.id}`
    return {
      slotId: role.id,
      defaultNameKey: `${prefix}.name`,
      roleSummaryKey: `${prefix}.summary`,
      soulTemplateKey: `${prefix}.soul`,
      defaultName: { zh: label, en: label },
      roleSummary: { zh: summary, en: summary },
      specialties: { zh: [], en: [] },
      deliveryRules: { zh: [], en: [] },
      boundaries: { zh: [], en: [] },
      readOnly: role.readOnly,
      ...(role.id === manifest.leadRole ? { isLead: true } : {}),
      preferredCapabilities: role.preferredCapabilities,
      ...(role.preferDifferentProviderFrom
        ? { preferDifferentProviderFrom: role.preferDifferentProviderFrom }
        : {})
    }
  })
}
