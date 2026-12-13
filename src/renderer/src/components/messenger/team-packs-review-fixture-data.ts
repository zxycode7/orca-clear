import type { LocalAgentProbeResult } from '../../../../shared/bots/local-agent-probe'
import type { TeamPackInspectionReport } from '../../../../shared/bots/team-pack-rpc-contracts'
import {
  computeGateCommandApprovalHash,
  type TeamPackManifest
} from '../../../../shared/bots/team-pack-schema'
import type { TeamPresetSlotBindingPlan } from '../../../../shared/bots/team-preset-slot-binding'

export const TEAM_PACKS_FIXTURE_TIMESTAMP = Date.UTC(2026, 11, 13, 15, 0)

const READY_PROBES: readonly LocalAgentProbeResult[] = [
  {
    agent: 'claude',
    displayName: 'Claude Code',
    hostId: 'local',
    status: 'ready',
    binaryPath: '/usr/local/bin/claude',
    version: '1.0.48',
    authSummary: 'Logged in (local CLI)',
    models: [{ id: 'claude-opus-4-1', label: 'Claude Opus 4.1', supportsReasoningEffort: true }],
    capabilityTags: ['reasoning', 'coding', 'multimodal'],
    probedAt: TEAM_PACKS_FIXTURE_TIMESTAMP
  },
  {
    agent: 'codex',
    displayName: 'Codex',
    hostId: 'local',
    status: 'ready',
    binaryPath: '/opt/homebrew/bin/codex',
    version: '0.32.1',
    authSummary: 'Logged in (~/.codex/auth.json)',
    models: [{ id: 'gpt-5-codex', label: 'GPT-5 Codex', supportsReasoningEffort: true }],
    capabilityTags: ['coding', 'reasoning'],
    probedAt: TEAM_PACKS_FIXTURE_TIMESTAMP
  }
]

const SAMPLE_MANIFEST: TeamPackManifest = {
  schemaVersion: 1,
  id: 'hardcore-fullstack-squad',
  name: 'Hardcore Fullstack Squad',
  version: '1.2.0',
  license: 'MIT',
  description:
    'Stateless three-role delivery squad with deterministic command gates and cross-model adversarial review.',
  leadRole: 'architect',
  roles: [
    {
      id: 'architect',
      name: 'Principal Architect',
      file: 'roles/architect.md',
      readOnly: true,
      preferredCapabilities: ['reasoning'],
      description: 'Scopes module boundaries, invariants, and verification criteria.'
    },
    {
      id: 'implementer',
      name: 'Systems Implementer',
      file: 'roles/implementer.md',
      readOnly: false,
      preferredCapabilities: ['coding'],
      description: 'Implements scoped workspace changes and runs deterministic checks.'
    },
    {
      id: 'reviewer',
      name: 'Adversarial Reviewer',
      file: 'roles/reviewer.md',
      readOnly: true,
      preferredCapabilities: ['reasoning'],
      preferDifferentProviderFrom: 'implementer',
      adversarialLens: 'architecture-correctness',
      description: 'Audits diffs read-only from an independent provider before acceptance.'
    }
  ],
  gatePresetsFile: 'gates.yaml',
  evalsDir: 'evals'
}

const HETEROGENEOUS_PLAN: TeamPresetSlotBindingPlan = {
  status: 'ready',
  readyAgents: READY_PROBES,
  needsAuthAgents: [],
  missingAgents: [],
  bindings: [
    {
      slotId: 'architect',
      agent: 'claude',
      displayName: 'Claude Code',
      model: 'claude-opus-4-1',
      matchedCapabilities: ['reasoning'],
      heterogeneousSatisfied: true,
      source: 'auto'
    },
    {
      slotId: 'implementer',
      agent: 'codex',
      displayName: 'Codex',
      model: 'gpt-5-codex',
      matchedCapabilities: ['coding'],
      heterogeneousSatisfied: true,
      source: 'auto'
    },
    {
      slotId: 'reviewer',
      agent: 'claude',
      displayName: 'Claude Code',
      model: 'claude-opus-4-1',
      matchedCapabilities: ['reasoning'],
      heterogeneousFrom: 'implementer',
      heterogeneousSatisfied: true,
      source: 'auto'
    }
  ],
  heterogeneousCoverage: {
    requestedPairs: 1,
    satisfiedPairs: 1,
    distinctReadyAgents: 2,
    distinctAssignedAgents: 2,
    fullCoverage: true
  },
  guidanceCode: 'heterogeneous-ready',
  guidance: {
    zh: 'Assigned 2 ready local agents across roles with cross-provider adversarial coverage.',
    en: 'Assigned 2 ready local agents across roles with cross-provider adversarial coverage.'
  }
}

const TYPECHECK_CMD = 'pnpm tc:node && pnpm tc:web'
const UNIT_TEST_CMD_V1 = 'pnpm test src/export/csv.test.ts --maxWorkers=2'
const UNIT_TEST_CMD_V2 = 'pnpm test src/export/csv.test.ts --reporter=verbose --maxWorkers=2'
const SECURITY_LINT_CMD = 'pnpm exec oxlint -c config/oxlint-design-system.json src/renderer/src'

export const FRESH_TEAM_PACK_REPORT: TeamPackInspectionReport = {
  packId: SAMPLE_MANIFEST.id,
  version: SAMPLE_MANIFEST.version,
  hostId: 'local',
  repoId: 'acme/orders-api',
  manifest: SAMPLE_MANIFEST,
  roles: SAMPLE_MANIFEST.roles.map((role) => ({ role, soulMarkdown: `# ${role.name}` })),
  bindingPlan: HETEROGENEOUS_PLAN,
  gateReviews: [
    {
      gateId: 'typecheck',
      kind: 'command',
      label: 'Strict Typecheck',
      command: TYPECHECK_CMD,
      required: true,
      commandHash: computeGateCommandApprovalHash(TYPECHECK_CMD),
      approvalStatus: 'unapproved'
    },
    {
      gateId: 'unit-tests',
      kind: 'command',
      label: 'Export Unit Suite',
      command: UNIT_TEST_CMD_V1,
      required: true,
      commandHash: computeGateCommandApprovalHash(UNIT_TEST_CMD_V1),
      approvalStatus: 'unapproved'
    },
    {
      gateId: 'schema-present',
      kind: 'file-exists',
      label: 'Manifest Present',
      required: false,
      approvalStatus: 'no-command'
    }
  ],
  requiresGateApproval: true,
  unapprovedGateIds: ['typecheck', 'unit-tests'],
  staleGateIds: [],
  evalCount: 3,
  warnings: []
}

export const STALE_TEAM_PACK_REPORT: TeamPackInspectionReport = {
  ...FRESH_TEAM_PACK_REPORT,
  version: '1.2.1',
  manifest: { ...SAMPLE_MANIFEST, version: '1.2.1' },
  gateReviews: [
    {
      gateId: 'typecheck',
      kind: 'command',
      label: 'Strict Typecheck',
      command: TYPECHECK_CMD,
      required: true,
      commandHash: computeGateCommandApprovalHash(TYPECHECK_CMD),
      approvalStatus: 'approved'
    },
    {
      gateId: 'unit-tests',
      kind: 'command',
      label: 'Export Unit Suite',
      command: UNIT_TEST_CMD_V2,
      required: true,
      commandHash: computeGateCommandApprovalHash(UNIT_TEST_CMD_V2),
      previousApprovedHash: computeGateCommandApprovalHash(UNIT_TEST_CMD_V1),
      approvalStatus: 'stale'
    },
    {
      gateId: 'design-lint',
      kind: 'command',
      label: 'Design System Lint',
      command: SECURITY_LINT_CMD,
      required: true,
      commandHash: computeGateCommandApprovalHash(SECURITY_LINT_CMD),
      approvalStatus: 'unapproved'
    }
  ],
  requiresGateApproval: true,
  unapprovedGateIds: ['design-lint'],
  staleGateIds: ['unit-tests'],
  warnings: ['git pull updated .orca-team/gates.yaml since your last approval on host local.']
}
