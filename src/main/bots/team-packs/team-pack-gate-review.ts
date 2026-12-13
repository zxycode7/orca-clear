import type { TeamPackGateReviewItem } from '../../../shared/bots/team-pack-rpc-contracts'
import {
  computeGateCommandApprovalHash,
  isGateApprovalValid,
  type GateApprovalFingerprint,
  type TeamPackGatePreset
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import { evaluateGateApproval, type GateApprovalStoreData } from './team-pack-approval-store'
import type { ValidTeamPack } from './team-pack-validator'

export function buildTeamPackGateReviews(
  gates: readonly TeamPackGatePreset[],
  store: GateApprovalStoreData,
  repoId: string,
  hostId: string
): TeamPackGateReviewItem[] {
  return gates.map((gate) => {
    if (!gate.command) {
      return {
        gateId: gate.id,
        kind: gate.kind,
        label: gate.label,
        required: gate.required,
        approvalStatus: 'no-command'
      }
    }
    const check = evaluateGateApproval(store, {
      repoId,
      hostId,
      gateId: gate.id,
      command: gate.command
    })
    if (check.status === 'approved') {
      return {
        gateId: gate.id,
        kind: gate.kind,
        label: gate.label,
        command: gate.command,
        required: gate.required,
        commandHash: check.currentHash,
        approvalStatus: 'approved'
      }
    }
    if (check.status === 'stale') {
      return {
        gateId: gate.id,
        kind: gate.kind,
        label: gate.label,
        command: gate.command,
        required: gate.required,
        commandHash: check.currentHash,
        previousApprovedHash: check.previousFingerprint.commandHash,
        approvalStatus: 'stale'
      }
    }
    return {
      gateId: gate.id,
      kind: gate.kind,
      label: gate.label,
      command: gate.command,
      required: gate.required,
      commandHash: check.currentHash,
      approvalStatus: 'unapproved'
    }
  })
}

export function verifyTeamPackGateApprovals(
  validated: ValidTeamPack,
  store: GateApprovalStoreData,
  input: {
    repoId: string
    hostId: string
    approvedGateCommandHashes: Readonly<Record<string, string>>
    allowExistingApprovals: boolean
    approvedAt: number
  }
): GateApprovalFingerprint[] {
  const fingerprints: GateApprovalFingerprint[] = []

  for (const gate of validated.gates) {
    if (!gate.command) {
      continue
    }
    const suppliedHash = input.approvedGateCommandHashes[gate.id]
    if (suppliedHash !== undefined) {
      if (!isGateApprovalValid(suppliedHash, gate.command)) {
        throw new OrcaDiagnosticError(
          'E_GATE_APPROVAL_STALE',
          `Submitted approval hash for gate "${gate.id}" does not match current gates.yaml command.`,
          {
            remediation:
              'Re-inspect the team pack to review the latest gate command text and approve the updated hash.',
            details: {
              gateId: gate.id,
              currentHash: computeGateCommandApprovalHash(gate.command)
            }
          }
        )
      }
      fingerprints.push({
        repoId: input.repoId,
        hostId: input.hostId,
        packId: validated.manifest.id,
        gateId: gate.id,
        commandHash: computeGateCommandApprovalHash(gate.command),
        approvedAt: input.approvedAt
      })
      continue
    }

    const existing = evaluateGateApproval(store, {
      repoId: input.repoId,
      hostId: input.hostId,
      gateId: gate.id,
      command: gate.command
    })
    if (input.allowExistingApprovals && existing.status === 'approved') {
      fingerprints.push(existing.fingerprint)
      continue
    }

    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      existing.status === 'stale'
        ? `Gate "${gate.id}" command changed since prior approval; explicit re-approval is required.`
        : `Explicit approval is required for gate "${gate.id}" command before applying this team pack.`,
      {
        remediation:
          'Review every command in gates.yaml and supply its verified approval hash to apply.',
        details: {
          gateId: gate.id,
          currentHash: existing.currentHash
        }
      }
    )
  }

  return fingerprints
}
