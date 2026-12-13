import { soulDescription } from '../bot-soul'

export type StructuredRoleLocale = 'zh' | 'en'

export type StructuredRoleFields = {
  name?: string
  summary: string
  specialties: string[]
  deliveryRules: string[]
  boundaries: string[]
  readOnly: boolean
}

export type CustomSoulSection = {
  heading: string
  body: string
}

export type ParsedStructuredRoleSoul = StructuredRoleFields & {
  customSections: CustomSoulSection[]
  leadingPreamble?: string
  extraIntro?: string
  lineEnding: '\n' | '\r\n'
  headingLocale: StructuredRoleLocale
}

export type SerializeStructuredRoleSoulInput = StructuredRoleFields & {
  customSections?: readonly CustomSoulSection[]
  leadingPreamble?: string
  extraIntro?: string
  lineEnding?: '\n' | '\r\n'
  headingLocale?: StructuredRoleLocale
}

type ManagedSectionKind = 'specialties' | 'deliveryRules' | 'boundaries' | 'access'

const MANAGED_ALIASES: Readonly<Record<ManagedSectionKind, readonly string[]>> = {
  specialties: ['specialties', 'areas of expertise', 'expertise', '擅长领域', '专长'],
  deliveryRules: [
    'delivery rules',
    'output discipline',
    'delivery standards',
    '交付规则',
    '交付标准',
    '输出准则'
  ],
  boundaries: [
    'boundaries',
    'prohibitions',
    'restrictions',
    '禁止越权边界',
    '工作边界',
    '边界与禁区',
    '禁止边界'
  ],
  access: ['access', 'permissions', 'write access', '权限', '写入权限']
}

const CANONICAL_HEADINGS: Readonly<
  Record<StructuredRoleLocale, Readonly<Record<ManagedSectionKind, string>>>
> = {
  en: {
    specialties: '## Specialties',
    deliveryRules: '## Delivery Rules',
    boundaries: '## Boundaries',
    access: '## Access'
  },
  zh: {
    specialties: '## 擅长领域',
    deliveryRules: '## 交付规则',
    boundaries: '## 禁止越权边界',
    access: '## 写入权限'
  }
}

const READ_ONLY_LINE: Readonly<Record<StructuredRoleLocale, string>> = {
  en: '- Read-only review (no workspace writes)',
  zh: '- 仅只读审查（禁止修改工作区文件）'
}

const BLOCK_PREFIX = /^(?:#{1,6}(?:\s|$)|[-*+>]\s|\d+[.)]\s|`{3}|~{3})/u
const FENCE_OPEN = /^[ \t]{0,3}(`{3,}|~{3,})/u
const H1_LINE = /^#[ \t]+(.+?)[ \t]*#*[ \t]*$/u
const H2_LINE = /^##[ \t]+(.+?)[ \t]*#*[ \t]*$/u
const LIST_MARKER = /^(?:[-*+]|[0-9]+[.)])[ \t]+/u
const READ_ONLY_RE =
  /\bread[- ]?only\b|no workspace writes|\u53EA\u8BFB|\u7981\u6B62\u4FEE\u6539|\u4E0D\u53EF\u5199/iu
const NEGATED_READ_ONLY_RE = /\bnot\s+read[- ]?only\b|\u975E\u53EA\u8BFB/iu
const CJK_RE = /[\u4e00-\u9fff]/u

function classifyHeading(rawTitle: string): ManagedSectionKind | null {
  const normalized = rawTitle.trim().replace(/\s+/gu, ' ').toLowerCase()
  for (const kind of Object.keys(MANAGED_ALIASES) as ManagedSectionKind[]) {
    if (MANAGED_ALIASES[kind].includes(normalized)) {
      return kind
    }
  }
  return null
}

function nextFenceState(
  line: string,
  fence: { char: string; length: number } | null
): { char: string; length: number } | null {
  const match = FENCE_OPEN.exec(line)
  if (!match) {
    return fence
  }
  const marker = match[1]
  if (!fence) {
    return { char: marker[0], length: marker.length }
  }
  return marker[0] === fence.char && marker.length >= fence.length && line.trim() === marker
    ? null
    : fence
}

function trimBlankLines(lines: readonly string[]): string[] {
  let start = 0
  let end = lines.length
  while (start < end && lines[start].trim().length === 0) {
    start += 1
  }
  while (end > start && lines[end - 1].trim().length === 0) {
    end -= 1
  }
  return lines.slice(start, end)
}

function parseListItems(lines: readonly string[]): string[] {
  return lines
    .map((line) => line.trim().replace(LIST_MARKER, '').trim())
    .filter((item) => item.length > 0)
}

function parseIntroBlocks(introLines: readonly string[]): {
  summary: string
  extraIntro?: string
} {
  const trimmed = trimBlankLines(introLines)
  if (trimmed.length === 0) {
    return { summary: '' }
  }
  let index = 0
  while (index < trimmed.length) {
    const line = trimmed[index]
    if (line.trim().length === 0 || BLOCK_PREFIX.test(line.trimStart())) {
      break
    }
    index += 1
  }
  const description = soulDescription(trimmed.slice(0, index).join('\n'))
  const summary = description ? description.replace(/^\\(?=[#>*+~`\d-])/u, '') : ''
  const rest = trimBlankLines(trimmed.slice(index))
  return { summary, ...(rest.length > 0 ? { extraIntro: rest.join('\n') } : {}) }
}

export function parseStructuredRoleSoul(soul: string): ParsedStructuredRoleSoul {
  const lineEnding: '\n' | '\r\n' = soul.includes('\r\n') ? '\r\n' : '\n'
  const lines = soul
    .replace(/^\uFEFF/u, '')
    .replace(/\r\n/gu, '\n')
    .split('\n')

  let activeFence: { char: string; length: number } | null = null
  let firstH1Index = -1
  let name: string | undefined
  const sectionStarts: { index: number; heading: string; title: string }[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const updatedFence = nextFenceState(line, activeFence)
    if (updatedFence !== activeFence) {
      activeFence = updatedFence
      continue
    }
    if (activeFence) {
      continue
    }
    if (firstH1Index === -1 && sectionStarts.length === 0) {
      const h1 = H1_LINE.exec(line)
      if (h1) {
        firstH1Index = index
        name = h1[1].trim()
        continue
      }
    }
    const h2 = H2_LINE.exec(line)
    if (h2) {
      sectionStarts.push({ index, heading: line.trimEnd(), title: h2[1].trim() })
    }
  }

  const preamble = firstH1Index > 0 ? trimBlankLines(lines.slice(0, firstH1Index)) : []
  const introEnd = sectionStarts[0]?.index ?? lines.length
  const { summary, extraIntro } = parseIntroBlocks(lines.slice(firstH1Index + 1, introEnd))

  const specialties: string[] = []
  const deliveryRules: string[] = []
  const boundaries: string[] = []
  const customSections: CustomSoulSection[] = []
  let readOnly = false
  let detectedLocale: StructuredRoleLocale | null = null

  for (let i = 0; i < sectionStarts.length; i += 1) {
    const current = sectionStarts[i]
    const bodyLines = trimBlankLines(
      lines.slice(current.index + 1, sectionStarts[i + 1]?.index ?? lines.length)
    )
    const kind = classifyHeading(current.title)
    if (!kind) {
      customSections.push({ heading: current.heading, body: bodyLines.join('\n') })
      continue
    }
    detectedLocale ??= CJK_RE.test(current.title) ? 'zh' : 'en'
    if (kind === 'specialties') {
      specialties.push(...parseListItems(bodyLines))
    } else if (kind === 'deliveryRules') {
      deliveryRules.push(...parseListItems(bodyLines))
    } else if (kind === 'boundaries') {
      boundaries.push(...parseListItems(bodyLines))
    } else {
      const joined = bodyLines.join('\n')
      readOnly =
        Boolean(joined.trim()) && !NEGATED_READ_ONLY_RE.test(joined) && READ_ONLY_RE.test(joined)
    }
  }

  const headingLocale: StructuredRoleLocale =
    detectedLocale ?? (CJK_RE.test(summary) || (name && CJK_RE.test(name)) ? 'zh' : 'en')

  return {
    ...(name ? { name } : {}),
    summary,
    specialties,
    deliveryRules,
    boundaries,
    readOnly,
    customSections,
    ...(preamble.length > 0 ? { leadingPreamble: preamble.join('\n') } : {}),
    ...(extraIntro ? { extraIntro } : {}),
    lineEnding,
    headingLocale
  }
}

function formatBulletSection(heading: string, items: readonly string[]): string | null {
  const cleaned = items.map((item) => item.trim().replace(/\s*\r?\n\s*/gu, ' ')).filter(Boolean)
  return cleaned.length > 0
    ? `${heading}\n\n${cleaned.map((item) => `- ${item}`).join('\n')}`
    : null
}

export function serializeStructuredRoleSoul(input: SerializeStructuredRoleSoulInput): string {
  const locale: StructuredRoleLocale = input.headingLocale ?? 'en'
  const lineEnding = input.lineEnding ?? '\n'
  const headings = CANONICAL_HEADINGS[locale]
  const blocks: string[] = []

  if (input.leadingPreamble?.trim()) {
    blocks.push(input.leadingPreamble.trim())
  }
  if (input.name?.trim()) {
    blocks.push(`# ${input.name.trim()}`)
  }
  const singleLineSummary = input.summary.trim().replace(/\s*\r?\n\s*/gu, ' ')
  if (singleLineSummary) {
    blocks.push(BLOCK_PREFIX.test(singleLineSummary) ? `\\${singleLineSummary}` : singleLineSummary)
  }
  if (input.extraIntro?.trim()) {
    blocks.push(input.extraIntro.trim())
  }

  for (const section of [
    formatBulletSection(headings.specialties, input.specialties),
    formatBulletSection(headings.deliveryRules, input.deliveryRules),
    formatBulletSection(headings.boundaries, input.boundaries),
    input.readOnly ? `${headings.access}\n\n${READ_ONLY_LINE[locale]}` : null
  ]) {
    if (section) {
      blocks.push(section)
    }
  }

  for (const custom of input.customSections ?? []) {
    const body = custom.body.replace(/\r\n/gu, '\n').trim()
    blocks.push(body ? `${custom.heading.trimEnd()}\n\n${body}` : custom.heading.trimEnd())
  }

  const content = blocks.length > 0 ? `${blocks.join('\n\n')}\n` : ''
  return lineEnding === '\r\n' ? content.replace(/\n/gu, '\r\n') : content
}

export function applyStructuredRoleFields(
  existingSoul: string,
  updates: Partial<StructuredRoleFields>,
  options?: { fallbackName?: string; headingLocale?: StructuredRoleLocale }
): string {
  const parsed = parseStructuredRoleSoul(existingSoul)
  return serializeStructuredRoleSoul({
    name: updates.name !== undefined ? updates.name : (parsed.name ?? options?.fallbackName),
    summary: updates.summary ?? parsed.summary,
    specialties: updates.specialties ?? parsed.specialties,
    deliveryRules: updates.deliveryRules ?? parsed.deliveryRules,
    boundaries: updates.boundaries ?? parsed.boundaries,
    readOnly: updates.readOnly ?? parsed.readOnly,
    customSections: parsed.customSections,
    leadingPreamble: parsed.leadingPreamble,
    extraIntro: parsed.extraIntro,
    lineEnding: parsed.lineEnding,
    headingLocale: options?.headingLocale ?? parsed.headingLocale
  })
}
