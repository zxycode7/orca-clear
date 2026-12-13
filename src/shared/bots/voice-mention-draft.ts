import type { VoiceHotwordMember } from './voice-hotwords'

export type VoiceMentionSpan = {
  botId: string
  name: string
  start: number
  end: number
}

export type VoiceMentionDraft = {
  text: string
  mentions: VoiceMentionSpan[]
  /** Voice dictation always lands as a reviewable draft and never auto-sends. */
  autoSend: false
}

const WHITESPACE_RUN = /\s+/gu
const ASCII_WORD_CHAR = /[A-Za-z0-9_]/u
const ASCII_PATH_BOUNDARY = /[A-Za-z0-9_/-]/u
const EMAIL_LOCAL_CHAR = /[\p{L}\p{N}_.%+-]/u

const PROTECTED_SPANS_PATTERN =
  /```[\s\S]*?(?:```|(?![\s\S]))|~~~[\s\S]*?(?:~~~|(?![\s\S]))|`[^`\n]*`|\b[\w.%+-]+@[\w.-]+\.[A-Za-z]{2,}\b/gu

const SPOKEN_AT_PREFIX_PATTERN = /\u827E\u7279\s*$/u
const SPOKEN_TRIGGER_BEFORE_PATTERN =
  /(?:\u8BA9|\u53EB|\u8BF7|\u627E|\u95EE\u4E00\u4E0B|\u95EE\u4E0B|\u95EE|\u4EA4\u7ED9|\u6D3E\u7ED9|\u5206\u6D3E\u7ED9|\u901A\u77E5|\u70B9\u540D|\u827E\u7279)\s*$|(?:^|[^\p{L}\p{N}_])(?:ask|tell|have|assign|ping|mention|hey|hi|at)\s+$/iu
const CHAIN_CONJUNCTION_PATTERN =
  /^(?:\s*(?:\u548C|\u8DDF|\u4E0E|\u4EE5\u53CA|\u8FD8\u6709|\u3001|\uFF0C|,|&)\s*|\s+and\s+)/iu

type RosterMatchEntry = {
  surface: string
  normalized: string
  botId: string
  canonicalName: string
  startsAscii: boolean
  endsAscii: boolean
  isShort: boolean
}

function normalizeLookupSurface(raw: string): string {
  return raw.replace(WHITESPACE_RUN, ' ').trim()
}

function buildRosterMatcherEntries(members: readonly VoiceHotwordMember[]): RosterMatchEntry[] {
  const bySurface = new Map<
    string,
    { surface: string; botIds: Set<string>; member: VoiceHotwordMember }
  >()

  const register = (rawSurface: string, member: VoiceHotwordMember): void => {
    const surface = normalizeLookupSurface(rawSurface)
    if (!surface) {
      return
    }
    const normalized = surface.toLocaleLowerCase()
    const existing = bySurface.get(normalized)
    if (existing) {
      existing.botIds.add(member.botId)
    } else {
      bySurface.set(normalized, { surface, botIds: new Set([member.botId]), member })
    }
  }

  for (const member of members) {
    const canonical = normalizeLookupSurface(member.name)
    if (!canonical || !member.botId.trim()) {
      continue
    }
    const normalizedMember: VoiceHotwordMember = { ...member, name: canonical }
    register(canonical, normalizedMember)
    if (canonical.includes(' ') && /^[A-Za-z0-9 _-]+$/u.test(canonical)) {
      register(canonical.replace(/\s+/gu, '-'), normalizedMember)
    }
    for (const alias of member.aliases ?? []) {
      register(alias, normalizedMember)
    }
  }

  const entries: RosterMatchEntry[] = []
  for (const [normalized, info] of bySurface.entries()) {
    // Ambiguous names shared by multiple bots are never guessed silently.
    if (info.botIds.size !== 1) {
      continue
    }
    entries.push({
      surface: info.surface,
      normalized,
      botId: info.member.botId,
      canonicalName: info.member.name,
      startsAscii: ASCII_WORD_CHAR.test(info.surface[0] ?? ''),
      endsAscii: ASCII_WORD_CHAR.test(info.surface.at(-1) ?? ''),
      isShort: [...info.surface].length < 2
    })
  }

  // Longest surface matches first so "Sage Bot" wins over "Sage".
  entries.sort((left, right) => {
    if (right.surface.length !== left.surface.length) {
      return right.surface.length - left.surface.length
    }
    return left.normalized < right.normalized ? -1 : left.normalized > right.normalized ? 1 : 0
  })
  return entries
}

function collectProtectedRanges(text: string): { start: number; end: number }[] {
  const ranges: { start: number; end: number }[] = []
  for (const match of text.matchAll(PROTECTED_SPANS_PATTERN)) {
    const start = match.index
    ranges.push({ start, end: start + match[0].length })
  }
  return ranges
}

function findProtectedRangeAt(
  ranges: readonly { start: number; end: number }[],
  index: number
): { start: number; end: number } | undefined {
  for (const range of ranges) {
    if (index >= range.start && index < range.end) {
      return range
    }
    if (range.start > index) {
      break
    }
  }
  return undefined
}

function matchesEntryAt(
  source: string,
  index: number,
  entry: RosterMatchEntry,
  precededByAt: boolean,
  hasSpokenContext: boolean
): boolean {
  if (entry.isShort && !precededByAt && !hasSpokenContext) {
    return false
  }
  const end = index + entry.surface.length
  if (end > source.length) {
    return false
  }
  if (source.slice(index, end).toLocaleLowerCase() !== entry.normalized) {
    return false
  }
  const before = index > 0 ? source[index - 1] : ''
  const after = end < source.length ? source[end] : ''

  // Any valid `@Name` is handled explicitly in Case 1; skipped `@` (e.g. emails or `@@`) must not re-match here.
  if (!precededByAt && before === '@') {
    return false
  }
  if (entry.startsAscii && !precededByAt) {
    if (before && ASCII_PATH_BOUNDARY.test(before)) {
      return false
    }
    if (before === '.' && index >= 2 && ASCII_WORD_CHAR.test(source[index - 2])) {
      return false
    }
  }
  if (entry.endsAscii) {
    if (after && ASCII_PATH_BOUNDARY.test(after)) {
      return false
    }
    if (after === '.' && end + 1 < source.length && ASCII_WORD_CHAR.test(source[end + 1])) {
      return false
    }
  }
  return true
}

/**
 * Resolves spoken Chinese/English member mentions against the bounded room roster
 * into canonical `@Name` draft spans. Never auto-sends.
 */
export function resolveVoiceMentionDraft(
  transcript: string,
  members: readonly VoiceHotwordMember[]
): VoiceMentionDraft {
  if (!transcript || members.length === 0) {
    return { text: transcript, mentions: [], autoSend: false }
  }

  const entries = buildRosterMatcherEntries(members)
  if (entries.length === 0) {
    return { text: transcript, mentions: [], autoSend: false }
  }

  const protectedRanges = collectProtectedRanges(transcript)
  const mentions: VoiceMentionSpan[] = []
  let output = ''
  let cursor = 0
  let lastMatchedSourceEnd = -1

  const emitMention = (matched: RosterMatchEntry, nextCursor: number): void => {
    const start = output.length
    output += `@${matched.canonicalName}`
    mentions.push({
      botId: matched.botId,
      name: matched.canonicalName,
      start,
      end: output.length
    })
    cursor = nextCursor
    lastMatchedSourceEnd = cursor
  }

  while (cursor < transcript.length) {
    const protectedRange = findProtectedRangeAt(protectedRanges, cursor)
    if (protectedRange) {
      output += transcript.slice(cursor, protectedRange.end)
      cursor = protectedRange.end
      continue
    }

    const ch = transcript[cursor]

    if (ch === '@') {
      const beforeAt = cursor > 0 ? transcript[cursor - 1] : ''
      const matched =
        beforeAt && (beforeAt === '@' || EMAIL_LOCAL_CHAR.test(beforeAt))
          ? undefined
          : entries.find((entry) => matchesEntryAt(transcript, cursor + 1, entry, true, true))
      if (matched) {
        emitMention(matched, cursor + 1 + matched.surface.length)
        continue
      }
      output += ch
      cursor += 1
      continue
    }

    if (ch === '艾' && transcript.startsWith('艾特', cursor)) {
      let nameStart = cursor + 2
      while (nameStart < transcript.length && /\s/u.test(transcript[nameStart])) {
        nameStart += 1
      }
      const matched = findProtectedRangeAt(protectedRanges, nameStart)
        ? undefined
        : entries.find((entry) => matchesEntryAt(transcript, nameStart, entry, true, true))
      if (matched) {
        emitMention(matched, nameStart + matched.surface.length)
        continue
      }
    }

    const prefixBefore = transcript.slice(Math.max(0, cursor - 24), cursor)
    const gap = lastMatchedSourceEnd !== -1 ? transcript.slice(lastMatchedSourceEnd, cursor) : ''
    const chainedAfterMention =
      lastMatchedSourceEnd !== -1 &&
      gap.match(CHAIN_CONJUNCTION_PATTERN)?.[0].length === gap.length &&
      gap.length > 0
    const hasSpokenContext = chainedAfterMention || SPOKEN_TRIGGER_BEFORE_PATTERN.test(prefixBefore)

    const matched = entries.find((entry) =>
      matchesEntryAt(transcript, cursor, entry, false, hasSpokenContext)
    )
    if (matched) {
      if (SPOKEN_AT_PREFIX_PATTERN.test(output)) {
        output = output.replace(SPOKEN_AT_PREFIX_PATTERN, '')
      }
      emitMention(matched, cursor + matched.surface.length)
      continue
    }

    output += ch
    cursor += 1
  }

  return { text: output, mentions, autoSend: false }
}

/** Distinct mentioned bot IDs in first-mention order for draft recipient previews. */
export function uniqueVoiceMentionBotIds(draft: Pick<VoiceMentionDraft, 'mentions'>): string[] {
  return [...new Set(draft.mentions.map((mention) => mention.botId))]
}
