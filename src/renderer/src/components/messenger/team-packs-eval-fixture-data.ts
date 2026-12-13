import type { TeamEvalReport } from '../../../../shared/bots/team-pack-rpc-contracts'
import { computeGateCommandApprovalHash } from '../../../../shared/bots/team-pack-schema'
import type { TeamEvalPromotionPreview } from './TeamEvalReportView'
import { TEAM_PACKS_FIXTURE_TIMESTAMP } from './team-packs-review-fixture-data'

export const TEAM_EVAL_MATRIX_REPORT: TeamEvalReport = {
  packId: 'hardcore-fullstack-squad',
  packVersion: '1.2.0',
  generatedAt: TEAM_PACKS_FIXTURE_TIMESTAMP,
  variants: [
    {
      variantId: 'claude-codex-cross',
      label: 'Claude Opus + Codex (Cross-model)',
      roleBindings: { architect: 'claude', implementer: 'codex', reviewer: 'claude' },
      metrics: {
        totalCases: 3,
        passedCases: 3,
        firstPassRate: 1,
        gateFailures: 0,
        autoRepairs: 0,
        adversarialBlockers: 2,
        totalTurns: 9,
        durationMs: 48_200
      },
      cases: [
        {
          caseId: 'csv-rfc4180-escaping',
          title: 'Escape quotes, commas, and CRLF per RFC 4180',
          variantId: 'claude-codex-cross',
          passed: true,
          firstPass: true,
          gateFailures: 0,
          autoRepairs: 0,
          adversarialBlockers: 1,
          totalTurns: 3,
          durationMs: 14_800,
          gates: [
            {
              gateId: 'unit-tests',
              kind: 'command',
              label: 'csv.test.ts',
              required: true,
              status: 'passed',
              durationMs: 920,
              summary: '14 passed'
            },
            {
              gateId: 'typecheck',
              kind: 'command',
              label: 'tc:node',
              required: true,
              status: 'passed',
              durationMs: 2_140,
              summary: '0 errors'
            }
          ]
        },
        {
          caseId: 'idempotent-retry-key',
          title: 'Deduplicate retried ledger writes under concurrency',
          variantId: 'claude-codex-cross',
          passed: true,
          firstPass: true,
          gateFailures: 0,
          autoRepairs: 0,
          adversarialBlockers: 1,
          totalTurns: 3,
          durationMs: 18_300,
          gates: [
            {
              gateId: 'unit-tests',
              kind: 'command',
              label: 'ledger-retry.test.ts',
              required: true,
              status: 'passed',
              durationMs: 1_410,
              summary: '9 passed'
            }
          ]
        },
        {
          caseId: 'path-containment-symlink',
          title: 'Reject symlink escape outside workspace root',
          variantId: 'claude-codex-cross',
          passed: true,
          firstPass: true,
          gateFailures: 0,
          autoRepairs: 0,
          adversarialBlockers: 0,
          totalTurns: 3,
          durationMs: 15_100,
          gates: [
            {
              gateId: 'unit-tests',
              kind: 'command',
              label: 'containment.test.ts',
              required: true,
              status: 'passed',
              durationMs: 740,
              summary: '11 passed'
            }
          ]
        }
      ]
    },
    {
      variantId: 'codex-kimi-cross',
      label: 'Codex + Kimi K2 (Cross-model)',
      roleBindings: { architect: 'kimi', implementer: 'codex', reviewer: 'kimi' },
      metrics: {
        totalCases: 3,
        passedCases: 3,
        firstPassRate: 0.6667,
        gateFailures: 1,
        autoRepairs: 1,
        adversarialBlockers: 1,
        totalTurns: 12,
        durationMs: 74_400
      },
      cases: []
    },
    {
      variantId: 'opencode-solo',
      label: 'OpenCode Solo (Single-agent)',
      roleBindings: { architect: 'opencode', implementer: 'opencode', reviewer: 'opencode' },
      metrics: {
        totalCases: 3,
        passedCases: 2,
        firstPassRate: 0.3333,
        gateFailures: 3,
        autoRepairs: 2,
        adversarialBlockers: 0,
        totalTurns: 16,
        durationMs: 125_000
      },
      cases: []
    }
  ],
  summary: {
    totalCases: 9,
    passedCases: 8,
    firstPassRate: 0.6667,
    gateFailures: 4,
    autoRepairs: 3,
    adversarialBlockers: 3,
    totalTurns: 37,
    durationMs: 247_600
  }
}

export const RULE_PROMOTION_PREVIEW: TeamEvalPromotionPreview = {
  targetKind: 'project-rule',
  targetRelativePath: 'AGENTS.md',
  isNewFile: false,
  proposedContentHash: computeGateCommandApprovalHash('agents-md-rfc4180-rule'),
  sourceSummary: 'Promoted from adversarial finding in csv-rfc4180-escaping (1 reviewer blocker).',
  unifiedDiff: [
    '--- AGENTS.md  (current)',
    '+++ AGENTS.md  (proposed)',
    '@@ -18,3 +18,7 @@',
    ' ## Project Review Rules',
    ' ',
    ' - Validate all relative workspace paths against symlink escapes before file reads.',
    '+- Quote CSV cells containing commas, double quotes, CR, or LF per RFC 4180 and double internal quotes.',
    '+- Verify streaming CSV exports with unit tests covering multi-line quoted payloads.'
  ].join('\n')
}

export const EVAL_PROMOTION_PREVIEW: TeamEvalPromotionPreview = {
  targetKind: 'eval-case',
  targetRelativePath: '.orca-team/evals/csv-rfc4180-escaping.yaml',
  isNewFile: true,
  proposedContentHash: computeGateCommandApprovalHash('eval-yaml-rfc4180'),
  unifiedDiff: [
    '--- .orca-team/evals/csv-rfc4180-escaping.yaml  (new file)',
    '+++ .orca-team/evals/csv-rfc4180-escaping.yaml  (proposed)',
    '@@ -0,0 +1,8 @@',
    '+id: csv-rfc4180-escaping',
    '+title: Escape quotes, commas, and CRLF per RFC 4180',
    '+prompt: Enforce RFC 4180 CSV escaping without changing existing public stream signatures.',
    '+gates:',
    '+  - kind: command',
    '+    label: Export Unit Suite',
    '+    command: pnpm test src/export/csv.test.ts --maxWorkers=2',
    '+    required: true'
  ].join('\n')
}
