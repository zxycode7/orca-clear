import type { EvidenceBundle } from '../../../../shared/bots/evidence-bundle'

const NOW = Date.UTC(2026, 11, 13, 15, 0)

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

const VISUAL_BEFORE_SVG = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" fill="#f5f5f5"/>
    <rect x="24" y="20" width="592" height="44" rx="8" fill="#ffffff" stroke="#e5e5e5"/>
    <rect x="40" y="36" width="128" height="12" rx="4" fill="#d4d4d4"/>
    <rect x="488" y="30" width="112" height="24" rx="6" fill="#e5e5e5"/>
    <rect x="24" y="80" width="592" height="256" rx="10" fill="#ffffff" stroke="#e5e5e5"/>
    <rect x="44" y="104" width="220" height="14" rx="4" fill="#a3a3a3"/>
    <rect x="44" y="132" width="552" height="1" fill="#e5e5e5"/>
    <rect x="44" y="152" width="380" height="10" rx="3" fill="#d4d4d4"/>
    <rect x="44" y="176" width="310" height="10" rx="3" fill="#e5e5e5"/>
    <rect x="44" y="212" width="552" height="100" rx="8" fill="#fafafa" stroke="#e5e5e5"/>
  </svg>`
)

const VISUAL_AFTER_SVG = svgDataUri(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
    <rect width="640" height="360" fill="#fafafa"/>
    <rect x="24" y="20" width="592" height="44" rx="8" fill="#ffffff" stroke="#d4d4d4"/>
    <circle cx="44" cy="42" r="5" fill="#147638"/>
    <rect x="58" y="36" width="136" height="12" rx="4" fill="#171717"/>
    <rect x="478" y="30" width="122" height="24" rx="6" fill="#171717"/>
    <rect x="24" y="80" width="286" height="256" rx="10" fill="#ffffff" stroke="#d4d4d4"/>
    <rect x="330" y="80" width="286" height="256" rx="10" fill="#ffffff" stroke="#d4d4d4"/>
    <rect x="44" y="104" width="140" height="12" rx="3" fill="#171717"/>
    <rect x="44" y="132" width="246" height="36" rx="6" fill="#f5f5f5" stroke="#e5e5e5"/>
    <rect x="44" y="180" width="246" height="36" rx="6" fill="#f5f5f5" stroke="#e5e5e5"/>
    <rect x="44" y="228" width="246" height="36" rx="6" fill="#f5f5f5" stroke="#e5e5e5"/>
    <rect x="350" y="104" width="120" height="12" rx="3" fill="#171717"/>
    <rect x="350" y="132" width="246" height="180" rx="8" fill="#f5f5f5" stroke="#e5e5e5"/>
  </svg>`
)

export const EVIDENCE_BUNDLE_READY: EvidenceBundle = {
  bundleId: 'bundle-ready-425162b',
  groupId: 'room-orders-export',
  planId: 'plan-ledger-v2',
  generatedAt: NOW,
  workspaceKind: 'git',
  commitSha: '425162b8c9d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8',
  branch: 'feat/evidence-living-canvas',
  verdict: 'ready-to-accept',
  changeStats: { filesChanged: 6, additions: 318, deletions: 44 },
  riskSpotlight: [
    {
      path: 'src/shared/bots/evidence-bundle.ts',
      additions: 148,
      deletions: 0,
      reasons: ['schema-change', 'public-api']
    },
    {
      path: 'src/main/bots/project-evidence-containment.ts',
      additions: 64,
      deletions: 12,
      reasons: ['auth-or-security']
    },
    {
      path: 'src/renderer/src/components/messenger/RoomLivingCanvas.tsx',
      additions: 106,
      deletions: 32,
      reasons: ['public-api']
    }
  ],
  gateMatrix: [
    {
      itemNumber: 1,
      gateId: 'typecheck',
      gateLabel: 'bun run tc:web && bun run tc:node',
      required: true,
      status: 'passed',
      exitCode: 0,
      durationMs: 1420,
      summary: '0 errors across 412 files.',
      logArtifactPath: 'artifacts/gates/typecheck.log'
    },
    {
      itemNumber: 2,
      gateId: 'unit-tests',
      gateLabel: 'vitest run room-annotation-tray & evidence-assembler',
      required: true,
      status: 'passed',
      exitCode: 0,
      durationMs: 486,
      summary: '18 passed (18 total), 0 skipped.'
    },
    {
      itemNumber: 3,
      gateId: 'design-lint',
      gateLabel: 'oxlint --config config/oxlint-design-system.json',
      required: true,
      status: 'passed',
      exitCode: 0,
      durationMs: 142
    }
  ],
  adversarialSummary: [
    {
      reviewerName: 'Architect',
      agent: 'Claude',
      model: 'Opus 4.1',
      lens: 'Architecture',
      heterogeneous: true,
      verdict: 'approve',
      blockingCount: 0,
      warningCount: 0
    },
    {
      reviewerName: 'Security Auditor',
      agent: 'Codex',
      model: 'o3',
      lens: 'Security & Containment',
      heterogeneous: true,
      verdict: 'approve',
      blockingCount: 0,
      warningCount: 0
    }
  ],
  visualProofs: [
    {
      id: 'desktop-1280',
      label: 'Desktop Living Canvas',
      viewport: '1280×800',
      beforePath: VISUAL_BEFORE_SVG,
      afterPath: VISUAL_AFTER_SVG
    },
    {
      id: 'narrow-390',
      label: 'Narrow Drawer',
      viewport: '390×844',
      afterPath: VISUAL_AFTER_SVG
    }
  ]
}

export const EVIDENCE_BUNDLE_ATTENTION: EvidenceBundle = {
  ...EVIDENCE_BUNDLE_READY,
  bundleId: 'bundle-attention-9f1a02c',
  commitSha: '9f1a02c4e5b6d7f8a9c0b1d2e3f4a5b6c7d8e9f0',
  verdict: 'needs-attention',
  changeStats: { filesChanged: 4, additions: 124, deletions: 19 },
  adversarialSummary: [
    {
      reviewerName: 'Architect',
      agent: 'Claude',
      model: 'Opus 4.1',
      lens: 'Visual Polish',
      heterogeneous: true,
      verdict: 'approve',
      blockingCount: 0,
      warningCount: 1
    }
  ],
  visualProofs: []
}

export const EVIDENCE_BUNDLE_BLOCKED: EvidenceBundle = {
  bundleId: 'bundle-blocked-8c7e11a',
  groupId: 'room-orders-export',
  planId: 'plan-ledger-v2',
  generatedAt: NOW,
  workspaceKind: 'folder',
  commitSha: '8c7e11a9d4f0c2e3b5a6d7e8f9a0b1c2d3e4f5a6',
  branch: 'orders-export-workspace',
  verdict: 'blocked',
  changeStats: { filesChanged: 5, additions: 211, deletions: 89 },
  riskSpotlight: [
    {
      path: 'src/main/bots/project-evidence-accept.ts',
      additions: 112,
      deletions: 48,
      reasons: ['auth-or-security', 'large-rewrite']
    },
    {
      path: 'src/shared/bots/legacy-export.ts',
      additions: 0,
      deletions: 41,
      reasons: ['deleted-file']
    }
  ],
  gateMatrix: [
    {
      itemNumber: 1,
      gateId: 'containment',
      gateLabel: 'vitest run project-evidence-assembler.test.ts',
      required: true,
      status: 'failed',
      exitCode: 1,
      durationMs: 618,
      summary: 'FAIL: symlink escape outside allowedVisualRoots was not rejected.',
      logArtifactPath: 'artifacts/gates/containment-attempt-2.log'
    },
    {
      itemNumber: 2,
      gateId: 'typecheck',
      gateLabel: 'bun run tc:node',
      required: true,
      status: 'passed',
      exitCode: 0,
      durationMs: 930
    }
  ],
  adversarialSummary: [
    {
      reviewerName: 'Security Auditor',
      agent: 'Codex',
      model: 'o3',
      lens: 'Path Containment',
      heterogeneous: true,
      verdict: 'request-changes',
      blockingCount: 1,
      warningCount: 1
    }
  ],
  visualProofs: []
}
