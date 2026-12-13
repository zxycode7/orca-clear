import { cp, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import {
  normalizeProbeHostId,
  type LocalAgentProbeResult
} from '../../../shared/bots/local-agent-probe'
import type {
  TeamPackApplyResult,
  TeamPackInspectionReport
} from '../../../shared/bots/team-pack-rpc-contracts'
import { teamPackRolesToPresetSlots } from '../../../shared/bots/team-pack-schema'
import {
  bindTeamPresetSlots,
  type SlotBindingOverrides
} from '../../../shared/bots/team-preset-slot-binding'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  probeLocalAgents,
  type LocalAgentProbeDeps
} from '../../agent-launch/preflight/local-agent-probe-runner'
import {
  readGateApprovalStore,
  recordGateApprovals,
  resolveTeamPackApprovalStorePath
} from './team-pack-approval-store'
import { extractTeamPackZipToTempDir, isTeamPackArchivePath } from './team-pack-archive'
import { buildTeamPackGateReviews, verifyTeamPackGateApprovals } from './team-pack-gate-review'
import { assertValidTeamPackDirectory } from './team-pack-validator'

export type InspectTeamPackInput = {
  sourcePath: string
  repoId: string
  hostId?: string
  probes?: readonly LocalAgentProbeResult[]
  probeDeps?: LocalAgentProbeDeps
  overrides?: SlotBindingOverrides
  approvalStorePath?: string
  userDataDir?: string
}

export type ApplyApprovedTeamPackInput = InspectTeamPackInput & {
  approvedGateCommandHashes: Readonly<Record<string, string>>
  allowExistingApprovals?: boolean
  destinationPackDir?: string
  now?: () => number
}

async function withResolvedPackDirectory<T>(
  sourcePathInput: string,
  run: (packDir: string) => Promise<T>
): Promise<T> {
  const sourcePath = resolve(sourcePathInput)
  if (!isTeamPackArchivePath(sourcePath)) {
    return run(sourcePath)
  }
  const extracted = await extractTeamPackZipToTempDir(sourcePath)
  try {
    return await run(extracted.packDir)
  } finally {
    await extracted.cleanup()
  }
}

async function resolveProbes(
  hostId: string,
  probes: readonly LocalAgentProbeResult[] | undefined,
  probeDeps: LocalAgentProbeDeps | undefined
): Promise<readonly LocalAgentProbeResult[]> {
  if (probes) {
    return probes
  }
  const response = await probeLocalAgents({ hostId, deps: probeDeps })
  return response.results
}

/** Validates a team pack, binds roles to ready host agents, and lists every gate command for review. */
export async function inspectTeamPackForProject(
  input: InspectTeamPackInput
): Promise<TeamPackInspectionReport> {
  const hostId = normalizeProbeHostId(input.hostId)
  const storePath = resolveTeamPackApprovalStorePath({
    approvalStorePath: input.approvalStorePath,
    userDataDir: input.userDataDir
  })

  return withResolvedPackDirectory(input.sourcePath, async (packDir) => {
    const validated = await assertValidTeamPackDirectory(packDir)
    const [probes, store] = await Promise.all([
      resolveProbes(hostId, input.probes, input.probeDeps),
      readGateApprovalStore(storePath)
    ])
    const slots = teamPackRolesToPresetSlots(validated.manifest)
    const bindingPlan = bindTeamPresetSlots(slots, probes, {
      overrides: input.overrides,
      preferredDefaultAgent: validated.manifest.defaultAgent
    })
    const gateReviews = buildTeamPackGateReviews(validated.gates, store, input.repoId, hostId)
    const unapprovedGateIds = gateReviews
      .filter((item) => item.approvalStatus === 'unapproved')
      .map((item) => item.gateId)
    const staleGateIds = gateReviews
      .filter((item) => item.approvalStatus === 'stale')
      .map((item) => item.gateId)

    return {
      packId: validated.manifest.id,
      version: validated.manifest.version,
      hostId,
      repoId: input.repoId,
      manifest: validated.manifest,
      roles: validated.roles,
      bindingPlan,
      gateReviews,
      requiresGateApproval: unapprovedGateIds.length > 0 || staleGateIds.length > 0,
      unapprovedGateIds,
      staleGateIds,
      evalCount: validated.evals.length,
      warnings: validated.warnings
    }
  })
}

/** Applies a team pack only after validating containment, agent readiness, and explicit gate command hashes. */
export async function applyApprovedTeamPack(
  input: ApplyApprovedTeamPackInput
): Promise<TeamPackApplyResult> {
  const hostId = normalizeProbeHostId(input.hostId)
  const storePath = resolveTeamPackApprovalStorePath({
    approvalStorePath: input.approvalStorePath,
    userDataDir: input.userDataDir
  })
  const now = input.now ?? Date.now

  return withResolvedPackDirectory(input.sourcePath, async (packDir) => {
    const validated = await assertValidTeamPackDirectory(packDir)
    const [probes, store] = await Promise.all([
      resolveProbes(hostId, input.probes, input.probeDeps),
      readGateApprovalStore(storePath)
    ])
    const slots = teamPackRolesToPresetSlots(validated.manifest)
    const bindingPlan = bindTeamPresetSlots(slots, probes, {
      overrides: input.overrides,
      preferredDefaultAgent: validated.manifest.defaultAgent
    })

    if (bindingPlan.status === 'blocked') {
      throw new OrcaDiagnosticError('E_AGENT_NOT_READY', bindingPlan.guidance.en, {
        remediation:
          'Install or sign in to at least one local CLI agent, then retry team pack apply.'
      })
    }

    const fingerprints = verifyTeamPackGateApprovals(validated, store, {
      repoId: input.repoId,
      hostId,
      approvedGateCommandHashes: input.approvedGateCommandHashes,
      allowExistingApprovals: input.allowExistingApprovals !== false,
      approvedAt: now()
    })

    if (fingerprints.length > 0) {
      await recordGateApprovals(storePath, fingerprints)
    }

    let destinationPackDir: string | undefined
    if (input.destinationPackDir) {
      destinationPackDir = resolve(input.destinationPackDir)
      if (destinationPackDir !== resolve(packDir)) {
        await mkdir(destinationPackDir, { recursive: true })
        await cp(packDir, destinationPackDir, { recursive: true, force: true })
      }
    }

    return {
      ok: true,
      repoId: input.repoId,
      hostId,
      packId: validated.manifest.id,
      version: validated.manifest.version,
      manifest: validated.manifest,
      bindingPlan,
      approvedGates: fingerprints,
      ...(destinationPackDir ? { destinationPackDir } : {})
    }
  })
}
