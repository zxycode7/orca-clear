import { describe, expect, it } from 'vitest'
import {
  ARTIFACT_ANNOTATION_HREF_PREFIX,
  ArtifactAnnotationAnchorSchema,
  MAX_ANNOTATION_HREF_LENGTH,
  buildAnnotationAnchorHref,
  extractAnnotationAnchorsFromMarkdown,
  formatAnnotationBatchMessage,
  parseAnnotationAnchorHref,
  type ArtifactAnnotationAnchor,
  type ArtifactAnnotationDraft
} from './artifact-annotation'

describe('artifact-annotation bidirectional codec and batch formatter', () => {
  it('round-trips all four anchor modalities losslessly including unicode and special chars', () => {
    const anchors: ArtifactAnnotationAnchor[] = [
      {
        kind: 'diff-line',
        filePath: 'src/checkout/[submit] (v2)/SubmitButton.tsx',
        commitSha: '425162b9c8e71a03f1234567890abcdef1234567',
        startLine: 88,
        endLine: 94,
        side: 'new'
      },
      {
        kind: 'browser-element',
        url: 'http://localhost:5173/checkout?tab=card&lang=zh#pay',
        selector: 'form[data-testid="pay"] > button.submit-primary:nth-child(2)',
        viewport: { width: 1280, height: 800 },
        box: { x: 412.5, y: 618.25, w: 148, h: 36 },
        cropImagePath: '.orca-artifacts/browser-grabs/submit-button.png'
      },
      {
        kind: 'document-range',
        filePath: 'docs/评审说明/design-spec.pdf',
        page: 4,
        quote: '“所有阻断项 [blocking] 必须附带客观证据 (行号/日志)”',
        offset: 1280
      },
      {
        kind: 'visual-point',
        artifactPath: 'screenshots/iphone-16/checkout-dark.png',
        normX: 0.4185,
        normY: 0.7825,
        device: 'iPhone 16 Pro (iOS 18)'
      }
    ]

    for (const anchor of anchors) {
      const href = buildAnnotationAnchorHref(anchor)
      expect(href.startsWith(`${ARTIFACT_ANNOTATION_HREF_PREFIX}v1.`)).toBe(true)
      expect(href).not.toMatch(/[()\s[\]]/u)
      expect(parseAnnotationAnchorHref(href)).toEqual(anchor)
    }
  })

  it('produces byte-identical hrefs regardless of input key ordering', () => {
    const first: ArtifactAnnotationAnchor = {
      kind: 'diff-line',
      filePath: 'src/app.ts',
      commitSha: 'abcdef1234567',
      startLine: 10,
      endLine: 12,
      side: 'old'
    }
    const reordered = {
      side: 'old',
      endLine: 12,
      startLine: 10,
      commitSha: 'abcdef1234567',
      filePath: 'src/app.ts',
      kind: 'diff-line'
    } as ArtifactAnnotationAnchor

    expect(buildAnnotationAnchorHref(first)).toBe(buildAnnotationAnchorHref(reordered))
  })

  it('formats a multi-modal batch message and parses every anchor back losslessly', () => {
    const drafts: ArtifactAnnotationDraft[] = [
      {
        id: 'ann-1',
        groupId: 'grp-checkout',
        sourceMessageId: 'msg-42',
        anchor: {
          kind: 'diff-line',
          filePath: 'src/checkout/SubmitButton.tsx',
          commitSha: '425162b9c8e71a03',
          startLine: 88,
          endLine: 88,
          side: 'new'
        },
        note: 'Avoid mutating draft state during render.\nUse a memoized selector instead.',
        targetMemberId: 'member-fe',
        createdAt: 1_765_000_000_000
      },
      {
        id: 'ann-2',
        groupId: 'grp-checkout',
        anchor: {
          kind: 'browser-element',
          url: 'http://localhost:5173/checkout',
          selector: 'button[data-testid="submit-btn"]',
          viewport: { width: 1280, height: 800 },
          box: { x: 80, y: 240, w: 120, h: 32 },
          cropImagePath: '.orca-artifacts/grabs/submit-btn.png'
        },
        note: 'Match submit button height to adjacent 32px input.',
        targetMemberId: 'member-fe',
        createdAt: 1_765_000_001_000
      },
      {
        id: 'ann-3',
        groupId: 'grp-checkout',
        anchor: {
          kind: 'document-range',
          filePath: 'docs/spec.md',
          page: 2,
          quote: 'Must preserve [scroll] anchor at 0px offset'
        },
        note: 'Clarify behavior when composer wraps to 3 lines.',
        createdAt: 1_765_000_002_000
      },
      {
        id: 'ann-4',
        groupId: 'grp-checkout',
        anchor: {
          kind: 'visual-point',
          artifactPath: 'captures/emulator-home.png',
          normX: 0.5,
          normY: 0.92,
          device: 'Pixel 9'
        },
        note: 'Bottom bar overlaps gesture pill.',
        createdAt: 1_765_000_003_000
      }
    ]

    const markdown = formatAnnotationBatchMessage(drafts, { targetMention: '前端开发' })
    expect(markdown.startsWith('@前端开发 4 review annotations:')).toBe(true)
    expect(markdown).toContain('Crop: `.orca-artifacts/grabs/submit-btn.png`')

    const extracted = extractAnnotationAnchorsFromMarkdown(markdown)
    expect(extracted).toHaveLength(4)
    expect(extracted.map((item) => item.anchor)).toEqual(drafts.map((draft) => draft.anchor))
    expect(extracted[0]!.label).toBe('src/checkout/SubmitButton.tsx:88@425162b')
    expect(extracted[2]!.label).toContain('Must preserve [scroll] anchor')
  })

  it('returns empty string for empty batch', () => {
    expect(formatAnnotationBatchMessage([])).toBe('')
  })

  it('rejects malformed, oversized, tampered, or invalid anchor hrefs and schemas', () => {
    expect(parseAnnotationAnchorHref('#orca-message-123')).toBeNull()
    expect(parseAnnotationAnchorHref(`${ARTIFACT_ANNOTATION_HREF_PREFIX}v2.abc`)).toBeNull()
    expect(parseAnnotationAnchorHref(`${ARTIFACT_ANNOTATION_HREF_PREFIX}v1.`)).toBeNull()
    expect(
      parseAnnotationAnchorHref(`${ARTIFACT_ANNOTATION_HREF_PREFIX}v1.!!!not-b64!!!`)
    ).toBeNull()
    expect(
      parseAnnotationAnchorHref(
        `${ARTIFACT_ANNOTATION_HREF_PREFIX}v1.${'A'.repeat(MAX_ANNOTATION_HREF_LENGTH)}`
      )
    ).toBeNull()

    expect(
      ArtifactAnnotationAnchorSchema.safeParse({
        kind: 'diff-line',
        filePath: 'src/a.ts',
        startLine: 20,
        endLine: 10,
        side: 'new'
      }).success
    ).toBe(false)

    expect(
      ArtifactAnnotationAnchorSchema.safeParse({
        kind: 'visual-point',
        artifactPath: 'a.png',
        normX: 1.05,
        normY: 0.5
      }).success
    ).toBe(false)

    expect(
      ArtifactAnnotationAnchorSchema.safeParse({
        kind: 'visual-point',
        artifactPath: 'a.png',
        normX: 0.5,
        normY: -0.01
      }).success
    ).toBe(false)
  })
})
