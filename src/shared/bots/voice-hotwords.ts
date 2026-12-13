export {
  resolveVoiceMentionDraft,
  uniqueVoiceMentionBotIds,
  type VoiceMentionDraft,
  type VoiceMentionSpan
} from './voice-mention-draft'

export const DEFAULT_VOICE_HOTWORDS_MAX_TOKENS = 256
export const MAX_VOICE_HOTWORDS_FILE_HINTS = 20
export const MAX_VOICE_HOTWORDS_BRANCH_CHARS = 48
export const MAX_VOICE_HOTWORDS_PROMPT_CHARS = 1024

export type VoiceHotwordMember = {
  botId: string
  name: string
  aliases?: readonly string[]
}

export type BuildLocalVoiceHotwordsPromptInput = {
  members: readonly VoiceHotwordMember[]
  projectFileHints?: readonly string[]
  activeBranch?: string | null
  maxApproxTokens?: number
}

const CONTROL_CHARS = /\p{Cc}+/gu
const WHITESPACE_RUN = /\s+/gu
const CJK_SCRIPT_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const TOKEN_SEGMENT_PATTERN =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[A-Za-z0-9]+|[^\s]/gu

function sliceUtf16Safe(value: string, maxChars: number): string {
  if (maxChars <= 0) {
    return ''
  }
  if (value.length <= maxChars) {
    return value
  }
  let end = maxChars
  // Never split a UTF-16 surrogate pair across the truncation boundary.
  const lastCode = value.charCodeAt(end - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1
  }
  return value.slice(0, end)
}

function sanitizeHotwordTerm(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(CONTROL_CHARS, ' ')
    .replace(WHITESPACE_RUN, ' ')
    .trim()
    .replace(/^[,.\uFF0C\u3002;:]+|[,.\uFF0C\u3002;:]+$/gu, '')
    .trim()
  return sliceUtf16Safe(cleaned, maxChars).trim()
}

function extractFileBasename(rawPath: string): string {
  const trimmed = rawPath
    .replace(CONTROL_CHARS, ' ')
    .trim()
    .replace(/[\\/]+$/u, '')
  if (!trimmed) {
    return ''
  }
  const base = trimmed.split(/[\\/]/u).pop()?.trim() ?? ''
  if (!base || base === '.' || base === '..') {
    return ''
  }
  return sanitizeHotwordTerm(base, 64)
}

function sanitizeBranchName(rawBranch: string | null | undefined): string {
  if (!rawBranch) {
    return ''
  }
  const stripped = rawBranch
    .replace(CONTROL_CHARS, ' ')
    .trim()
    .replace(/^refs\/(?:heads|remotes)\//u, '')
  return sanitizeHotwordTerm(stripped, MAX_VOICE_HOTWORDS_BRANCH_CHARS)
}

/** Conservative multilingual Whisper BPE token estimate (CJK weighted higher than ASCII). */
export function estimateApproxWhisperTokens(text: string): number {
  const trimmed = text.trim()
  if (!trimmed) {
    return 0
  }
  let tokens = 0
  for (const match of trimmed.matchAll(TOKEN_SEGMENT_PATTERN)) {
    const segment = match[0]
    if (CJK_SCRIPT_CHAR.test(segment)) {
      tokens += 1.5
    } else if (/^[A-Za-z0-9]+$/u.test(segment)) {
      tokens += Math.ceil(segment.length / 4)
    } else {
      tokens += 1
    }
  }
  return Math.ceil(tokens)
}

/**
 * Builds a tightly bounded offline Whisper initial prompt containing room member names,
 * concise active branch, and up to 20 high-frequency project file basenames.
 */
export function buildLocalVoiceHotwordsPrompt({
  members,
  projectFileHints = [],
  activeBranch,
  maxApproxTokens = DEFAULT_VOICE_HOTWORDS_MAX_TOKENS
}: BuildLocalVoiceHotwordsPromptInput): string {
  const tokenBudget = Number.isFinite(maxApproxTokens) ? Math.floor(maxApproxTokens) : 0
  if (tokenBudget <= 0) {
    return ''
  }

  const seen = new Set<string>()
  const orderedCandidates: string[] = []
  const enqueue = (raw: string, maxChars: number): boolean => {
    const term = sanitizeHotwordTerm(raw, maxChars)
    if (!term) {
      return false
    }
    const key = term.toLocaleLowerCase()
    if (seen.has(key)) {
      return false
    }
    seen.add(key)
    orderedCandidates.push(term)
    return true
  }

  // Room members come first so roster recognition is never starved by repository filenames.
  for (const member of members) {
    enqueue(member.name, 64)
  }

  const branch = sanitizeBranchName(activeBranch)
  if (branch) {
    enqueue(branch, MAX_VOICE_HOTWORDS_BRANCH_CHARS)
  }

  let fileHintsAdded = 0
  for (const hint of projectFileHints) {
    if (fileHintsAdded >= MAX_VOICE_HOTWORDS_FILE_HINTS) {
      break
    }
    const basename = extractFileBasename(hint)
    if (basename && enqueue(basename, 64)) {
      fileHintsAdded += 1
    }
  }

  for (const member of members) {
    for (const alias of member.aliases ?? []) {
      enqueue(alias, 64)
    }
  }

  if (orderedCandidates.length === 0) {
    return ''
  }

  const admitted: string[] = []
  for (const candidate of orderedCandidates) {
    const formatted = `${[...admitted, candidate].join(', ')}.`
    if (
      formatted.length <= MAX_VOICE_HOTWORDS_PROMPT_CHARS &&
      estimateApproxWhisperTokens(formatted) <= tokenBudget
    ) {
      admitted.push(candidate)
    }
  }

  return admitted.length > 0 ? `${admitted.join(', ')}.` : ''
}
