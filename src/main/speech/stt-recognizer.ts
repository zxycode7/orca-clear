import { availableParallelism } from 'node:os'

export const MAX_STT_HOTWORDS_PROMPT_CHARS = 1024

/** Internal wire prefix carrying a per-stream hotwords prompt inside `open` vocabulary payloads. */
export const STT_HOTWORDS_PROMPT_VOCAB_PREFIX = '\u0000orca:hotwords:'

const HOTWORDS_CONTROL_CHARS = /\p{Cc}+/gu
const HOTWORDS_WHITESPACE = /\s+/gu

// Past ~8 threads decode slowed 2-4x under load in the 2026-11 benchmark; E-cores and SMT siblings
// don't help. Half the logical CPUs is close to the performance cores on Apple silicon and SMT x86.
export function sttPerformanceCoreThreads(): number {
  const logical = availableParallelism()
  return Math.min(logical, 8, Math.max(4, Math.floor(logical / 2)))
}

/** Sanitizes and clamps a local Whisper hotwords prompt to <= 1024 chars with empty-string fallback. */
export function clampSttHotwordsPrompt(prompt?: string): string {
  if (typeof prompt !== 'string') {
    return ''
  }
  const normalized = prompt
    .replace(HOTWORDS_CONTROL_CHARS, ' ')
    .replace(HOTWORDS_WHITESPACE, ' ')
    .trim()
  if (!normalized) {
    return ''
  }
  if (normalized.length <= MAX_STT_HOTWORDS_PROMPT_CHARS) {
    return normalized
  }
  let end = MAX_STT_HOTWORDS_PROMPT_CHARS
  const lastCode = normalized.charCodeAt(end - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1
  }
  return normalized.slice(0, end).trimEnd()
}

/**
 * Builds the offline `transcribe-cpp` context prompt from stream vocabulary and optional
 * local hotwords prompt, clamping hotwords to <= 1024 chars with empty-string fallback.
 */
export function buildTranscribeCppContextPrompt(
  vocabulary: readonly string[],
  hotwordsPrompt?: string,
  defaultHotwordsPrompt?: string
): string {
  const plainVocabulary: string[] = []
  let encodedHotwords: string | undefined
  for (const entry of vocabulary) {
    if (entry.startsWith(STT_HOTWORDS_PROMPT_VOCAB_PREFIX)) {
      encodedHotwords = entry.slice(STT_HOTWORDS_PROMPT_VOCAB_PREFIX.length)
    } else if (entry.trim()) {
      plainVocabulary.push(entry)
    }
  }

  const clampedHotwords = clampSttHotwordsPrompt(
    hotwordsPrompt ?? encodedHotwords ?? defaultHotwordsPrompt
  )
  // A plain list as context, not the `vocabulary` option: in the 2026-11 dev bench that dropped
  // Whisper's sentence-final periods. Whisper keeps a long prompt's end, so the first terms go last.
  const vocabPrompt =
    plainVocabulary.length > 0 ? `${plainVocabulary.toReversed().join(', ')}.` : ''

  if (!clampedHotwords) {
    return vocabPrompt
  }
  if (!vocabPrompt) {
    return clampedHotwords
  }
  const combined = `${vocabPrompt} ${clampedHotwords}`
  if (combined.length <= MAX_STT_HOTWORDS_PROMPT_CHARS) {
    return combined
  }
  const remaining = MAX_STT_HOTWORDS_PROMPT_CHARS - clampedHotwords.length - 1
  if (remaining <= 0) {
    return clampedHotwords
  }
  const vocabTail = vocabPrompt.slice(-remaining).trimStart()
  return vocabTail ? `${vocabTail} ${clampedHotwords}` : clampedHotwords
}

export function withSttContextPrompt<T extends { prompt?: string }>(
  baseOptions: T,
  supportsContextPrompt: boolean,
  vocabulary: readonly string[],
  hotwordsPrompt?: string,
  defaultHotwordsPrompt?: string
): T {
  if (!supportsContextPrompt) {
    return baseOptions
  }
  const prompt = buildTranscribeCppContextPrompt(vocabulary, hotwordsPrompt, defaultHotwordsPrompt)
  return prompt ? { ...baseOptions, prompt } : baseOptions
}

export type SttRecognizerInit = {
  /** The node_modules directory holding transcribe-cpp. */
  speechModulesDir: string
  modelDir: string
  files: string[]
  sampleRate: number
  /** Absent = auto-detect. */
  language?: string
  /** Silero VAD GGUF; when present, offline models show live text at each pause. */
  vadModelPath?: string
  /** Optional offline Whisper context prompt (clamped to <= 1024 chars). */
  hotwordsPrompt?: string
}

export type SttRecognizerEvent =
  /** Newly committed text; `samples` counts the stream's input-rate samples it and earlier chunks account for. */
  | { type: 'chunk'; streamId: string; text: string; samples: number }
  /** The uncommitted text so far, which may still change; the next chunk replaces it. */
  | { type: 'partial'; streamId: string; text: string }
  /** Pause-cut streams only: speech was heard whose text hasn't arrived yet. */
  | { type: 'speech-pending'; streamId: string; pending: boolean }
  /** A load step finished, so a slow load is told apart from a hung GPU. */
  | { type: 'loading' }

export type SttRecognizerPost = (event: SttRecognizerEvent) => void

/** One loaded model in the speech host child, shared by every dictation stream; calls never overlap. */
export type SttRecognizer = {
  /** Starts a stream that expects these spellings and optional offline hotwords prompt. */
  open(streamId: string, vocabulary: readonly string[], hotwordsPrompt?: string): void
  feed(streamId: string, samples: Float32Array, sampleRate: number): Promise<void>
  /** Decode the stream's buffered audio, post its text and drop the stream; may throw after posting. */
  finish(streamId: string): Promise<void>
  /** Drop the stream's audio undecoded. */
  discard(streamId: string): void
  /** Called on a cancel's arrival, ahead of the queue: skip the stream's remaining chunks; the running decode finishes. */
  cancel(streamId: string): void
}
