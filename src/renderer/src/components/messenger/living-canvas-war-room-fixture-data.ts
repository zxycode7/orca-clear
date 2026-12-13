import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import type { ArtifactAnnotationDraft } from '../../../../shared/bots/artifact-annotation'
import type { ProjectChatRun } from '../../../../shared/bots/bot-group-transcript'
import type { ProjectAgenda } from '../../../../shared/bots/project-agenda'

const NOW = Date.UTC(2026, 11, 13, 15, 0)

export const FIXTURE_BOTS = [
  makeTestBot({
    id: 'architect',
    name: 'Architect',
    agent: 'claude',
    launch: { model: 'claude-opus-4-1' },
    folderWorkspaceId: 'home-architect'
  }),
  makeTestBot({
    id: 'builder-core',
    name: 'Builder Core',
    agent: 'codex',
    launch: { model: 'o3' },
    folderWorkspaceId: 'home-builder-core'
  }),
  makeTestBot({
    id: 'builder-ui',
    name: 'Builder UI',
    agent: 'claude',
    launch: { model: 'claude-sonnet-4' },
    folderWorkspaceId: 'home-builder-ui'
  }),
  makeTestBot({
    id: 'reviewer',
    name: 'Security Auditor',
    agent: 'codex',
    launch: { model: 'o3' },
    folderWorkspaceId: 'home-reviewer'
  })
]

export const FIXTURE_TRAY_MEMBERS = FIXTURE_BOTS.map((bot) => ({ id: bot.id, name: bot.name }))

export const WAR_ROOM_SIX_NODE_AGENDA: ProjectAgenda = {
  protocolVersion: 2,
  title: 'Evidence Bundle & Living Canvas Delivery',
  lead: { id: 'architect', name: 'Architect', session: 'sess-architect' },
  phase: 'working',
  round: 1,
  turnsUsed: 9,
  budget: { maxAutoRepairRounds: 1, maxItemGateRetries: 2, maxTotalTurns: 24 },
  items: [
    {
      id: 'item-1',
      owner: { id: 'architect', name: 'Architect', session: 'sess-architect' },
      task: 'Lock EvidenceBundle & ArtifactAnnotation Zod schemas',
      accept: 'Round-trip schema and verdict determinism tests pass.',
      reported: true,
      receipt: 'msg-receipt-1',
      gateState: 'passed',
      gates: [
        {
          id: 'g1',
          kind: 'command',
          label: 'vitest shared schemas',
          timeoutMs: 30000,
          required: true
        }
      ],
      gateReceipts: [
        {
          gateId: 'g1',
          attempt: 1,
          status: 'passed',
          exitCode: 0,
          durationMs: 312,
          summary: '12/12 passed',
          finishedAt: NOW
        }
      ]
    },
    {
      id: 'item-2',
      owner: { id: 'builder-core', name: 'Builder Core', session: 'sess-core' },
      task: 'Implement deterministic host evidence assembler',
      accept: 'Risk spotlight and containment guards pass in <150ms.',
      after: [1],
      reported: true,
      receipt: 'msg-receipt-2',
      gateState: 'passed',
      gates: [
        {
          id: 'g2',
          kind: 'command',
          label: 'vitest assembler',
          timeoutMs: 30000,
          required: true,
          workingDir: 'sub-worktree'
        }
      ],
      gateReceipts: [
        {
          gateId: 'g2',
          attempt: 1,
          status: 'passed',
          exitCode: 0,
          durationMs: 428,
          summary: '9/9 passed',
          finishedAt: NOW
        }
      ]
    },
    {
      id: 'item-3',
      owner: { id: 'builder-ui', name: 'Builder UI', session: 'sess-ui' },
      task: 'Build 30s EvidenceBundleView & AnnotationTray',
      accept: 'Zero design-system lint errors; dual-theme fixtures verified.',
      after: [1],
      dispatch: 'msg-dispatch-3',
      gateState: 'running',
      gates: [
        {
          id: 'g3',
          kind: 'command',
          label: 'oxlint design-system',
          timeoutMs: 30000,
          required: true,
          workingDir: 'sub-worktree'
        }
      ]
    },
    {
      id: 'item-4',
      owner: { id: 'reviewer', name: 'Security Auditor', session: 'sess-review' },
      task: 'Audit offline HTML export & visual proof containment',
      accept: 'Blocks path traversal and inline script injection.',
      after: [1],
      dispatch: 'msg-dispatch-4',
      failed: true,
      blocker: 'Symlink path inside visualProofs escaped containment check on attempt #2.',
      gateState: 'failed',
      gates: [
        {
          id: 'g4',
          kind: 'command',
          label: 'vitest export security',
          timeoutMs: 30000,
          required: true,
          workingDir: 'sub-worktree'
        }
      ],
      gateReceipts: [
        {
          gateId: 'g4',
          attempt: 2,
          status: 'failed',
          exitCode: 1,
          durationMs: 618,
          summary: 'Expected E_PATH_OUTSIDE_WORKSPACE for symlinked PNG',
          finishedAt: NOW
        }
      ]
    },
    {
      id: 'item-5',
      owner: { id: 'builder-ui', name: 'Builder UI', session: 'sess-ui' },
      task: 'Wire RoomLivingCanvas 3-mode switcher & Esc focus return',
      accept: 'Focus / Canvas / War Room transitions keep 0px CLS.',
      after: [2, 3],
      gates: [
        { id: 'g5', kind: 'command', label: 'bun run tc:web', timeoutMs: 60000, required: true }
      ]
    },
    {
      id: 'item-6',
      owner: { id: 'architect', name: 'Architect', session: 'sess-architect' },
      task: 'Final cross-model verification & offline evidence bundle',
      accept: 'All gates green and zero blocking review findings.',
      after: [4, 5],
      gates: [
        {
          id: 'g6',
          kind: 'visual-check',
          label: 'Dual-theme 2x CDP shots',
          timeoutMs: 60000,
          required: true
        }
      ]
    }
  ]
}

export const WAR_ROOM_RUNS: readonly ProjectChatRun[] = [
  {
    botId: 'builder-ui',
    botName: 'Builder UI',
    agent: 'claude',
    operationId: 'op-3',
    sessionId: 'sess-ui',
    memberSessionId: 'sess-ui',
    state: 'running',
    assignment: 'Build 30s EvidenceBundleView & AnnotationTray',
    post: { id: 'msg-dispatch-3', at: NOW - 45_000, from: 'architect' }
  }
]

export const WAR_ROOM_SUB_WORKTREES = new Map<number, string>([
  [2, 'wt/assembler'],
  [3, 'wt/living-canvas'],
  [4, 'wt/export-audit']
])

export const SAMPLE_ANNOTATIONS: readonly ArtifactAnnotationDraft[] = [
  {
    id: 'ann-diff',
    groupId: 'room-orders-export',
    anchor: {
      kind: 'diff-line',
      filePath: 'src/shared/bots/evidence-bundle.ts',
      commitSha: '425162b8c9d4',
      startLine: 160,
      endLine: 176,
      side: 'new'
    },
    note: 'Keep computeEvidenceVerdict strict when required gates time out.',
    createdAt: NOW - 180_000
  },
  {
    id: 'ann-browser',
    groupId: 'room-orders-export',
    anchor: {
      kind: 'browser-element',
      url: 'http://localhost:5173/messenger',
      selector: '[data-slot="evidence-bundle-view"] > section:first-child',
      viewport: { width: 1280, height: 800 }
    },
    note: 'Tighten Executive Strip button gap to 8px so secondary export stays on one row.',
    createdAt: NOW - 120_000
  },
  {
    id: 'ann-doc',
    groupId: 'room-orders-export',
    anchor: {
      kind: 'document-range',
      filePath: 'docs/spatial-workbench-and-evidence.md',
      page: 2,
      quote: '本地自包含 HTML/Markdown 证据归档包'
    },
    note: 'Confirm offline HTML export bundles inline base64 visual proofs without external URLs.',
    createdAt: NOW - 60_000
  },
  {
    id: 'ann-visual',
    groupId: 'room-orders-export',
    anchor: {
      kind: 'visual-point',
      artifactPath: 'artifacts/narrow-390-after.png',
      normX: 0.78,
      normY: 0.14,
      device: 'iPhone 16 Pro'
    },
    note: 'Verify 30s Review button wraps without colliding with diff stats on 390px screens.',
    createdAt: NOW - 20_000
  }
]
