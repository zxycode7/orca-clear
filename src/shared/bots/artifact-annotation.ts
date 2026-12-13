import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const ARTIFACT_ANNOTATION_HREF_PREFIX = '#orca-annotation-'
export const ARTIFACT_ANNOTATION_HREF_VERSION = 'v1'
export const MAX_ANNOTATION_HREF_LENGTH = 8192

const B64_ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const B64_LOOKUP = Int8Array.from({ length: 128 }, (_, i) =>
  B64_ALPHA.indexOf(String.fromCharCode(i))
)
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8', { fatal: true })
const ANNOTATION_LINK_PATTERN = /\[((?:\\.|[^\]\\])*)\]\((#orca-annotation-[A-Za-z0-9._-]+)\)/gu

const diffLineAnchorObject = () =>
  z.object({
    kind: z.literal('diff-line'),
    filePath: z.string().min(1).max(1024),
    commitSha: z.string().min(1).max(128).optional(),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    side: z.enum(['old', 'new'])
  })

const browserElementAnchorObject = () =>
  z.object({
    kind: z.literal('browser-element'),
    url: z.string().min(1).max(2048),
    selector: z.string().min(1).max(1024),
    viewport: z.object({ width: z.number().int().positive(), height: z.number().int().positive() }),
    box: z
      .object({
        x: z.number().finite(),
        y: z.number().finite(),
        w: z.number().finite().nonnegative(),
        h: z.number().finite().nonnegative()
      })
      .optional(),
    cropImagePath: z.string().min(1).max(1024).optional()
  })

const documentRangeAnchorObject = () =>
  z.object({
    kind: z.literal('document-range'),
    filePath: z.string().min(1).max(1024),
    page: z.number().int().positive().optional(),
    quote: z.string().min(1).max(1000),
    offset: z.number().int().nonnegative().optional()
  })

const visualPointAnchorObject = () =>
  z.object({
    kind: z.literal('visual-point'),
    artifactPath: z.string().min(1).max(1024),
    normX: z.number().finite().min(0).max(1),
    normY: z.number().finite().min(0).max(1),
    device: z.string().min(1).max(120).optional()
  })

export const DiffLineAnchorSchema = lazyZodSchema(() =>
  diffLineAnchorObject().refine((anchor) => anchor.endLine >= anchor.startLine, {
    message: 'endLine must be greater than or equal to startLine'
  })
)
export const BrowserElementAnchorSchema = lazyZodSchema(() => browserElementAnchorObject())
export const DocumentRangeAnchorSchema = lazyZodSchema(() => documentRangeAnchorObject())
export const VisualPointAnchorSchema = lazyZodSchema(() => visualPointAnchorObject())

export const ArtifactAnnotationAnchorSchema = lazyZodSchema(() =>
  z
    .discriminatedUnion('kind', [
      diffLineAnchorObject(),
      browserElementAnchorObject(),
      documentRangeAnchorObject(),
      visualPointAnchorObject()
    ])
    .superRefine((anchor, ctx) => {
      if (anchor.kind === 'diff-line' && anchor.endLine < anchor.startLine) {
        ctx.addIssue({
          code: 'custom',
          path: ['endLine'],
          message: 'endLine must be greater than or equal to startLine'
        })
      }
    })
)

export const ArtifactAnnotationDraftSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).max(160),
    groupId: z.string().min(1).max(160),
    sourceMessageId: z.string().min(1).max(160).optional(),
    anchor: ArtifactAnnotationAnchorSchema,
    note: z.string().min(1).max(4000),
    targetMemberId: z.string().min(1).max(160).optional(),
    createdAt: z.number().int().nonnegative()
  })
)

export type DiffLineAnchor = z.infer<typeof DiffLineAnchorSchema>
export type BrowserElementAnchor = z.infer<typeof BrowserElementAnchorSchema>
export type DocumentRangeAnchor = z.infer<typeof DocumentRangeAnchorSchema>
export type VisualPointAnchor = z.infer<typeof VisualPointAnchorSchema>
export type ArtifactAnnotationAnchor = z.infer<typeof ArtifactAnnotationAnchorSchema>
export type ArtifactAnnotationDraft = z.infer<typeof ArtifactAnnotationDraftSchema>
export type FormatAnnotationBatchOptions = { targetMention?: string; intro?: string }
export type ExtractedAnnotationAnchor = {
  label: string
  href: string
  anchor: ArtifactAnnotationAnchor
}

const b64Val = (encoded: string, idx: number): number => {
  const code = encoded.charCodeAt(idx)
  return code < 128 ? B64_LOOKUP[code]! : -1
}

function encodeBase64Url(bytes: Uint8Array): string {
  let out = ''
  let i = 0
  for (; i + 3 <= bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!
    out += `${B64_ALPHA[(n >> 18) & 63]!}${B64_ALPHA[(n >> 12) & 63]!}${B64_ALPHA[(n >> 6) & 63]!}${B64_ALPHA[n & 63]!}`
  }
  const rem = bytes.length - i
  if (rem > 0) {
    const n = (bytes[i]! << 16) | (rem === 2 ? bytes[i + 1]! << 8 : 0)
    out += `${B64_ALPHA[(n >> 18) & 63]!}${B64_ALPHA[(n >> 12) & 63]!}${rem === 2 ? B64_ALPHA[(n >> 6) & 63]! : ''}`
  }
  return out
}

function decodeBase64Url(encoded: string): Uint8Array | null {
  const len = encoded.length
  if (len === 0 || len % 4 === 1) {
    return null
  }
  const output = new Uint8Array(Math.floor((len * 3) / 4))
  let out = 0
  let i = 0
  for (; i + 4 <= len; i += 4) {
    const a = b64Val(encoded, i)
    const b = b64Val(encoded, i + 1)
    const c = b64Val(encoded, i + 2)
    const d = b64Val(encoded, i + 3)
    if ((a | b | c | d) < 0) {
      return null
    }
    const n = (a << 18) | (b << 12) | (c << 6) | d
    output[out++] = (n >> 16) & 0xff
    output[out++] = (n >> 8) & 0xff
    output[out++] = n & 0xff
  }
  const rem = len - i
  if (rem > 0) {
    const a = b64Val(encoded, i)
    const b = b64Val(encoded, i + 1)
    const c = rem === 3 ? b64Val(encoded, i + 2) : 0
    if ((a | b | c) < 0 || (rem === 2 ? (b & 0x0f) !== 0 : (c & 0x03) !== 0)) {
      return null
    }
    output[out++] = ((a << 2) | (b >> 4)) & 0xff
    if (rem === 3) {
      output[out] = (((b & 0x0f) << 4) | (c >> 2)) & 0xff
    }
  }
  return output
}

function canonicalizeAnchor(anchor: ArtifactAnnotationAnchor): ArtifactAnnotationAnchor {
  switch (anchor.kind) {
    case 'diff-line':
      return {
        kind: 'diff-line',
        filePath: anchor.filePath,
        ...(anchor.commitSha !== undefined ? { commitSha: anchor.commitSha } : {}),
        startLine: anchor.startLine,
        endLine: anchor.endLine,
        side: anchor.side
      }
    case 'browser-element':
      return {
        kind: 'browser-element',
        url: anchor.url,
        selector: anchor.selector,
        viewport: { width: anchor.viewport.width, height: anchor.viewport.height },
        ...(anchor.box !== undefined
          ? { box: { x: anchor.box.x, y: anchor.box.y, w: anchor.box.w, h: anchor.box.h } }
          : {}),
        ...(anchor.cropImagePath !== undefined ? { cropImagePath: anchor.cropImagePath } : {})
      }
    case 'document-range':
      return {
        kind: 'document-range',
        filePath: anchor.filePath,
        ...(anchor.page !== undefined ? { page: anchor.page } : {}),
        quote: anchor.quote,
        ...(anchor.offset !== undefined ? { offset: anchor.offset } : {})
      }
    case 'visual-point':
      return {
        kind: 'visual-point',
        artifactPath: anchor.artifactPath,
        normX: anchor.normX,
        normY: anchor.normY,
        ...(anchor.device !== undefined ? { device: anchor.device } : {})
      }
  }
}

export function buildAnnotationAnchorHref(anchor: ArtifactAnnotationAnchor): string {
  const canonical = canonicalizeAnchor(ArtifactAnnotationAnchorSchema.parse(anchor))
  const encoded = encodeBase64Url(textEncoder.encode(JSON.stringify(canonical)))
  const href = `${ARTIFACT_ANNOTATION_HREF_PREFIX}${ARTIFACT_ANNOTATION_HREF_VERSION}.${encoded}`
  if (href.length > MAX_ANNOTATION_HREF_LENGTH) {
    throw new Error('Annotation anchor payload exceeds maximum link length.')
  }
  return href
}

export function parseAnnotationAnchorHref(href: string): ArtifactAnnotationAnchor | null {
  const prefix = `${ARTIFACT_ANNOTATION_HREF_PREFIX}${ARTIFACT_ANNOTATION_HREF_VERSION}.`
  if (!href.startsWith(prefix) || href.length > MAX_ANNOTATION_HREF_LENGTH) {
    return null
  }
  const bytes = decodeBase64Url(href.slice(prefix.length))
  if (!bytes) {
    return null
  }
  try {
    const parsed = ArtifactAnnotationAnchorSchema.safeParse(JSON.parse(textDecoder.decode(bytes)))
    return parsed.success ? canonicalizeAnchor(parsed.data) : null
  } catch {
    return null
  }
}

const clampLine = (text: string, max: number): string => {
  const clean = text.replace(/\s+/gu, ' ').trim()
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`
}

const escapeLinkLabel = (label: string): string =>
  label
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/[\\[\]]/gu, '\\$&')

const unescapeLinkLabel = (label: string): string => label.replace(/\\([\\[\]])/gu, '$1')

export function formatAnnotationAnchorLabel(anchor: ArtifactAnnotationAnchor): string {
  switch (anchor.kind) {
    case 'diff-line': {
      const range =
        anchor.startLine === anchor.endLine
          ? `${anchor.startLine}`
          : `${anchor.startLine}-${anchor.endLine}`
      const sha = anchor.commitSha ? `@${anchor.commitSha.slice(0, 7)}` : ''
      return `${anchor.filePath}:${range}${sha}${anchor.side === 'old' ? ' (old)' : ''}`
    }
    case 'browser-element':
      return `browser · ${clampLine(anchor.selector, 64)} (${anchor.viewport.width}×${anchor.viewport.height})`
    case 'document-range':
      return `${anchor.filePath}${anchor.page !== undefined ? ` · p.${anchor.page}` : ''} · "${clampLine(anchor.quote, 48)}"`
    case 'visual-point':
      return `${anchor.artifactPath} @ (${anchor.normX.toFixed(2)}, ${anchor.normY.toFixed(2)})${anchor.device ? ` · ${anchor.device}` : ''}`
  }
}

export function formatAnnotationLink(anchor: ArtifactAnnotationAnchor, label?: string): string {
  return `[${escapeLinkLabel(label ?? formatAnnotationAnchorLabel(anchor))}](${buildAnnotationAnchorHref(anchor)})`
}

export function formatAnnotationBatchMessage(
  drafts: readonly ArtifactAnnotationDraft[],
  options: FormatAnnotationBatchOptions = {}
): string {
  if (drafts.length === 0) {
    return ''
  }
  const mentionRaw = options.targetMention?.trim()
  const mention = mentionRaw ? (mentionRaw.startsWith('@') ? mentionRaw : `@${mentionRaw}`) : ''
  const prefix = mention ? `${mention} ` : ''
  const intro = options.intro?.trim()
  const count = drafts.length === 1 ? '1 review annotation' : `${drafts.length} review annotations`
  const header = intro ? `${prefix}${intro}` : `${prefix}${count}:`

  const sections = drafts.map((draft, index) => {
    const validated = ArtifactAnnotationDraftSchema.parse(draft)
    const noteLines = validated.note
      .replace(/\r\n?/gu, '\n')
      .trim()
      .split('\n')
      .map((line, i) => (i === 0 ? `   - ${line}` : `     ${line}`))
    const lines = [`${index + 1}. ${formatAnnotationLink(validated.anchor)}`, ...noteLines]
    if (validated.anchor.kind === 'browser-element' && validated.anchor.cropImagePath) {
      lines.push(`   - Crop: \`${validated.anchor.cropImagePath}\``)
    }
    return lines.join('\n')
  })
  return `${header}\n\n${sections.join('\n')}`
}

export function extractAnnotationAnchorsFromMarkdown(
  markdown: string
): ExtractedAnnotationAnchor[] {
  const results: ExtractedAnnotationAnchor[] = []
  ANNOTATION_LINK_PATTERN.lastIndex = 0
  for (
    let match = ANNOTATION_LINK_PATTERN.exec(markdown);
    match !== null;
    match = ANNOTATION_LINK_PATTERN.exec(markdown)
  ) {
    const anchor = parseAnnotationAnchorHref(match[2] ?? '')
    if (anchor) {
      results.push({ label: unescapeLinkLabel(match[1] ?? ''), href: match[2]!, anchor })
    }
  }
  return results
}
