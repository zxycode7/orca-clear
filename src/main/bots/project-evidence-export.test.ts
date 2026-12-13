import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { EvidenceBundle } from '../../shared/bots/evidence-bundle'
import {
  exportEvidenceBundleFile,
  renderEvidenceBundleHtml,
  renderEvidenceBundleMarkdown
} from './project-evidence-export'

const tempDirs: string[] = []

async function createTempRoot() {
  const root = await mkdtemp(join(tmpdir(), 'orca-evidence-export-'))
  tempDirs.push(root)
  const userDataDir = join(root, 'user-data')
  const workspaceDir = join(root, 'workspace')
  const outsideDir = join(root, 'outside')
  await Promise.all([
    mkdir(userDataDir, { recursive: true }),
    mkdir(join(workspaceDir, 'captures'), { recursive: true }),
    mkdir(outsideDir, { recursive: true })
  ])
  return { root, userDataDir, workspaceDir, outsideDir }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

function buildSampleBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    bundleId: 'ev-2026-001',
    groupId: 'grp-billing',
    planId: 'plan-export',
    generatedAt: 1_765_100_000_000,
    workspaceKind: 'git',
    commitSha: '425162b9c8e71a03f1234567890abcdef1234567',
    branch: 'task/order-export',
    verdict: 'ready-to-accept',
    changeStats: { filesChanged: 4, additions: 248, deletions: 32 },
    riskSpotlight: [
      {
        path: 'src/main/auth/token-guard.ts',
        additions: 140,
        deletions: 12,
        reasons: ['auth-or-security']
      }
    ],
    gateMatrix: [
      {
        itemNumber: 1,
        gateLabel: 'pnpm tc:node',
        required: true,
        status: 'passed',
        exitCode: 0,
        durationMs: 1420,
        logArtifactPath: 'grp-billing/plan-export/item-1-tc-attempt-1.log'
      }
    ],
    adversarialSummary: [
      {
        reviewerName: 'Claude Architect',
        agent: 'claude',
        model: 'claude-opus-4-6',
        lens: 'architecture-correctness',
        heterogeneous: true,
        verdict: 'approve',
        blockingCount: 0,
        warningCount: 0
      }
    ],
    visualProofs: [
      {
        id: 'visual-1',
        label: 'Checkout desktop light',
        viewport: '1440x900',
        afterPath: '/workspace/captures/after.png'
      }
    ],
    ...overrides
  }
}

describe('project-evidence-export offline HTML and Markdown renderer', () => {
  it('renders 100% offline monochrome HTML with zero external assets and strict CSP', () => {
    const html = renderEvidenceBundleHtml(buildSampleBundle())

    expect(html).toContain('<!DOCTYPE html>')
    expect(html).toContain('Content-Security-Policy')
    expect(html).toContain("default-src 'none'")
    expect(html).toContain("script-src 'none'")
    expect(html).toContain('prefers-color-scheme: dark')
    expect(html).toContain('tabular-nums')
    expect(html).toContain('Ready to accept')
    expect(html).toContain('425162b')
    expect(html).toContain('1.42 s')
    expect(html).not.toMatch(/https?:\/\//iu)
    expect(html).not.toMatch(/<script\b/iu)
    expect(html).not.toMatch(/<link\b/iu)
    expect(html).not.toMatch(/@import\b/iu)
  })

  it('escapes all HTML/XSS payloads across every bundle field and rejects unsafe image URIs', () => {
    const xssPayload = '<script>alert("xss")</script>"\'><img src=x onerror=alert(1)>'
    const bundle = buildSampleBundle({
      bundleId: `id-${xssPayload}`,
      groupId: `grp-${xssPayload}`,
      branch: `branch-${xssPayload}`,
      commitSha: `sha-${xssPayload}`,
      riskSpotlight: [
        {
          path: `src/auth/${xssPayload}.ts`,
          additions: 10,
          deletions: 2,
          reasons: ['auth-or-security']
        }
      ],
      gateMatrix: [
        {
          itemNumber: 1,
          gateLabel: xssPayload,
          status: 'failed',
          durationMs: 50,
          summary: xssPayload,
          logArtifactPath: xssPayload
        }
      ],
      adversarialSummary: [
        {
          reviewerName: xssPayload,
          agent: xssPayload,
          model: xssPayload,
          lens: xssPayload,
          heterogeneous: false,
          verdict: 'request-changes',
          blockingCount: 1,
          warningCount: 0
        }
      ],
      visualProofs: [
        {
          id: 'v-xss',
          label: xssPayload,
          viewport: xssPayload,
          afterPath: '/workspace/captures/unsafe.svg'
        }
      ]
    })

    const unsafeVisuals = new Map<string, string>([
      ['/workspace/captures/unsafe.svg', 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4=']
    ])

    const html = renderEvidenceBundleHtml(bundle, {
      title: xssPayload,
      embeddedVisuals: unsafeVisuals
    })

    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img src=x')
    expect(html).not.toMatch(/<img\b[^>]*onerror=/iu)
    expect(html).not.toContain('data:image/svg+xml')
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('renders clean Markdown escaping pipe characters and newlines inside tables', () => {
    const md = renderEvidenceBundleMarkdown(
      buildSampleBundle({
        gateMatrix: [
          {
            itemNumber: 1,
            gateLabel: 'lint | test\nmultiline',
            status: 'passed',
            exitCode: 0,
            durationMs: 250
          }
        ]
      })
    )

    expect(md).toContain('# Verification Evidence Bundle')
    expect(md).toContain('| #1 | lint \\| test multiline | required | passed | 0 | 250 ms | — |')
    expect(md).toContain('Claude Architect')
    expect(md).toContain('`src/main/auth/token-guard.ts`')
  })

  it('exports self-contained HTML with embedded raster visual proofs and enforces output containment', async () => {
    const { userDataDir, workspaceDir, outsideDir } = await createTempRoot()
    const pngPath = join(workspaceDir, 'captures', 'after.png')
    // Minimal valid 1x1 PNG header bytes for offline base64 embedding check.
    const minimalPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    )
    await writeFile(pngPath, minimalPng)

    const bundle = buildSampleBundle({
      visualProofs: [
        {
          id: 'visual-1',
          label: 'Checkout desktop light',
          viewport: '1440x900',
          afterPath: pngPath
        }
      ]
    })

    const htmlExport = await exportEvidenceBundleFile(bundle, {
      userDataDir,
      allowedVisualRoots: [workspaceDir]
    })
    expect(htmlExport.format).toBe('html')
    expect(htmlExport.path.endsWith('grp-billing/exports/ev-2026-001.html')).toBe(true)

    const writtenHtml = await readFile(htmlExport.path, 'utf8')
    expect(writtenHtml).toContain('data:image/png;base64,iVBORw0KGgo')

    const mdExport = await exportEvidenceBundleFile(bundle, {
      format: 'markdown',
      userDataDir
    })
    expect(mdExport.path.endsWith('grp-billing/exports/ev-2026-001.md')).toBe(true)

    await expect(
      exportEvidenceBundleFile(bundle, {
        userDataDir,
        outputPath: join(outsideDir, 'escaped.html')
      })
    ).rejects.toMatchObject({ code: 'E_WORKSPACE_BOUNDARY' })
  })
})
