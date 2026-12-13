import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import * as z from 'zod'
import {
  GateApprovalFingerprintSchema,
  computeGateCommandApprovalHash,
  gateApprovalStorageKey,
  isGateApprovalValid,
  type GateApprovalFingerprint,
  type TeamPackGatePreset
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'

export const TEAM_PACK_APPROVAL_STORE_FILE = 'team-pack-gate-approvals.json'

const GateApprovalStoreFileSchema = lazyZodSchema(() =>
  z
    .object({
      schemaVersion: z.literal(1),
      approvals: z.record(z.string(), GateApprovalFingerprintSchema)
    })
    .strict()
)

export type GateApprovalStoreData = z.infer<typeof GateApprovalStoreFileSchema>

export type GateApprovalCheckResult =
  | { status: 'approved'; fingerprint: GateApprovalFingerprint; currentHash: string }
  | { status: 'stale'; previousFingerprint: GateApprovalFingerprint; currentHash: string }
  | { status: 'unapproved'; currentHash: string }

export type ApprovalStorePathOptions = {
  approvalStorePath?: string
  userDataDir?: string
}

export function resolveTeamPackApprovalStorePath(options: ApprovalStorePathOptions = {}): string {
  if (options.approvalStorePath) {
    return resolve(options.approvalStorePath)
  }
  const baseDir = options.userDataDir ? resolve(options.userDataDir) : join(homedir(), '.orca')
  return join(baseDir, TEAM_PACK_APPROVAL_STORE_FILE)
}

export async function readGateApprovalStore(storePath: string): Promise<GateApprovalStoreData> {
  const raw = await readFile(storePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  })
  if (raw === null) {
    return { schemaVersion: 1, approvals: {} }
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      `Gate approval store at "${storePath}" is corrupted; re-approve team pack gates.`,
      { remediation: 'Run `orca team import --pack .orca-team` to review and re-approve gates.' }
    )
  }
  const parsed = GateApprovalStoreFileSchema.safeParse(parsedJson)
  if (!parsed.success) {
    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      `Gate approval store at "${storePath}" has an unsupported format; re-approve team pack gates.`
    )
  }
  return parsed.data
}

export async function writeGateApprovalStore(
  storePath: string,
  data: GateApprovalStoreData
): Promise<void> {
  const resolved = resolve(storePath)
  await mkdir(dirname(resolved), { recursive: true })
  const tempPath = `${resolved}.${process.pid}.${randomUUID()}.tmp`
  const content = `${JSON.stringify(data, null, 2)}\n`
  try {
    await writeFile(tempPath, content, { encoding: 'utf8', mode: 0o600 })
    await rename(tempPath, resolved)
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => undefined)
    throw error
  }
}

export async function recordGateApprovals(
  storePath: string,
  fingerprints: readonly GateApprovalFingerprint[]
): Promise<GateApprovalStoreData> {
  const store = await readGateApprovalStore(storePath)
  const nextApprovals: Record<string, GateApprovalFingerprint> = { ...store.approvals }
  for (const rawEntry of fingerprints) {
    const entry = GateApprovalFingerprintSchema.parse(rawEntry)
    const key = gateApprovalStorageKey(entry.repoId, entry.hostId, entry.gateId)
    nextApprovals[key] = entry
  }
  const updated: GateApprovalStoreData = {
    schemaVersion: 1,
    approvals: nextApprovals
  }
  await writeGateApprovalStore(storePath, updated)
  return updated
}

export function evaluateGateApproval(
  store: GateApprovalStoreData,
  input: { repoId: string; hostId: string; gateId: string; command: string }
): GateApprovalCheckResult {
  const currentHash = computeGateCommandApprovalHash(input.command)
  const key = gateApprovalStorageKey(input.repoId, input.hostId, input.gateId)
  const existing = store.approvals[key]
  if (!existing) {
    return { status: 'unapproved', currentHash }
  }
  if (isGateApprovalValid(existing.commandHash, input.command)) {
    return { status: 'approved', fingerprint: existing, currentHash }
  }
  return { status: 'stale', previousFingerprint: existing, currentHash }
}

/** Verifies every executable gate command matches its persisted approval fingerprint. */
export async function assertGateCommandsApproved(
  storePath: string,
  input: {
    repoId: string
    hostId: string
    gates: readonly Pick<TeamPackGatePreset, 'id' | 'label' | 'command'>[]
  }
): Promise<void> {
  const executableGates = input.gates.filter(
    (gate): gate is Pick<TeamPackGatePreset, 'id' | 'label'> & { command: string } =>
      typeof gate.command === 'string' && gate.command.length > 0
  )
  if (executableGates.length === 0) {
    return
  }
  const store = await readGateApprovalStore(storePath)
  for (const gate of executableGates) {
    const check = evaluateGateApproval(store, {
      repoId: input.repoId,
      hostId: input.hostId,
      gateId: gate.id,
      command: gate.command
    })
    if (check.status === 'stale') {
      throw new OrcaDiagnosticError(
        'E_GATE_APPROVAL_STALE',
        `Gate "${gate.id}" command changed since last approval; re-review required before execution.`,
        {
          remediation:
            'Inspect the updated gates.yaml command verbatim and re-approve it before running.',
          details: {
            gateId: gate.id,
            repoId: input.repoId,
            hostId: input.hostId,
            currentHash: check.currentHash
          }
        }
      )
    }
    if (check.status === 'unapproved') {
      throw new OrcaDiagnosticError(
        'E_GATE_APPROVAL_STALE',
        `Gate "${gate.id}" command has not been explicitly approved on this host.`,
        {
          remediation:
            'Inspect the team pack and approve each command in gates.yaml before running.',
          details: {
            gateId: gate.id,
            repoId: input.repoId,
            hostId: input.hostId,
            currentHash: check.currentHash
          }
        }
      )
    }
  }
}
