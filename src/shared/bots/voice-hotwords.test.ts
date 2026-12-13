import { describe, expect, it } from 'vitest'
import {
  buildLocalVoiceHotwordsPrompt,
  estimateApproxWhisperTokens,
  MAX_VOICE_HOTWORDS_FILE_HINTS,
  MAX_VOICE_HOTWORDS_PROMPT_CHARS,
  resolveVoiceMentionDraft,
  uniqueVoiceMentionBotIds,
  type VoiceHotwordMember
} from './voice-hotwords'

const ROSTER: VoiceHotwordMember[] = [
  { botId: 'bot-qinghe', name: '青禾', aliases: ['清河'] },
  { botId: 'bot-achuan', name: '阿川' },
  { botId: 'bot-arch', name: 'Architect', aliases: ['架构师'] },
  { botId: 'bot-reviewer', name: 'Code Reviewer' },
  { botId: 'bot-sage', name: 'Sage' },
  { botId: 'bot-sage-bot', name: 'Sage Bot' }
]

describe('buildLocalVoiceHotwordsPrompt', () => {
  it('builds a concise prompt containing members, branch, and file basenames without directory paths', () => {
    const prompt = buildLocalVoiceHotwordsPrompt({
      members: ROSTER.slice(0, 3),
      projectFileHints: [
        'src/main/bots/project-agenda.ts',
        'src\\shared\\bots\\needs-you-feed.ts',
        'src/main/bots/project-agenda.ts'
      ],
      activeBranch: 'refs/heads/feat/needs-you-voice'
    })

    expect(prompt).toContain('青禾')
    expect(prompt).toContain('阿川')
    expect(prompt).toContain('Architect')
    expect(prompt).toContain('feat/needs-you-voice')
    expect(prompt).toContain('project-agenda.ts')
    expect(prompt).toContain('needs-you-feed.ts')
    expect(prompt).not.toContain('src/main')
    expect(prompt).not.toContain('refs/heads/')
    expect(prompt.endsWith('.')).toBe(true)
    expect(estimateApproxWhisperTokens(prompt)).toBeLessThanOrEqual(256)
    expect(prompt.length).toBeLessThanOrEqual(MAX_VOICE_HOTWORDS_PROMPT_CHARS)
  })

  it('caps file hints at 20 and enforces strict token and character ceilings on oversized inputs', () => {
    const manyFiles = Array.from({ length: 45 }, (_, index) => `src/dir/file-${index + 1}.ts`)
    const prompt = buildLocalVoiceHotwordsPrompt({
      members: ROSTER,
      projectFileHints: manyFiles,
      activeBranch: `feature/${'very-long-branch-segment-'.repeat(8)}`,
      maxApproxTokens: 256
    })

    expect(prompt).toContain('file-1.ts')
    expect(prompt).toContain(`file-${MAX_VOICE_HOTWORDS_FILE_HINTS}.ts`)
    expect(prompt).not.toContain(`file-${MAX_VOICE_HOTWORDS_FILE_HINTS + 1}.ts`)
    expect(estimateApproxWhisperTokens(prompt)).toBeLessThanOrEqual(256)
    expect(prompt.length).toBeLessThanOrEqual(MAX_VOICE_HOTWORDS_PROMPT_CHARS)

    const tightPrompt = buildLocalVoiceHotwordsPrompt({
      members: ROSTER,
      projectFileHints: manyFiles,
      activeBranch: 'main',
      maxApproxTokens: 24
    })
    expect(tightPrompt.length).toBeGreaterThan(0)
    expect(estimateApproxWhisperTokens(tightPrompt)).toBeLessThanOrEqual(24)
    expect(tightPrompt).toContain('青禾')
  })

  it('returns an empty string when inputs are empty or token budget is zero', () => {
    expect(buildLocalVoiceHotwordsPrompt({ members: [] })).toBe('')
    expect(buildLocalVoiceHotwordsPrompt({ members: ROSTER, maxApproxTokens: 0 })).toBe('')
  })
})

describe('resolveVoiceMentionDraft', () => {
  it('resolves mixed Chinese/English spoken multi-member assignments into canonical @pills with zero auto-send', () => {
    const draft = resolveVoiceMentionDraft('让青禾和阿川看一下 project-agenda 的门禁状态', ROSTER)

    expect(draft.autoSend).toBe(false)
    expect(draft.text).toBe('让@青禾和@阿川看一下 project-agenda 的门禁状态')
    expect(draft.mentions).toHaveLength(2)
    expect(draft.mentions[0]).toMatchObject({ botId: 'bot-qinghe', name: '青禾' })
    expect(draft.mentions[1]).toMatchObject({ botId: 'bot-achuan', name: '阿川' })
    for (const mention of draft.mentions) {
      expect(draft.text.slice(mention.start, mention.end)).toBe(`@${mention.name}`)
    }
    expect(uniqueVoiceMentionBotIds(draft)).toEqual(['bot-qinghe', 'bot-achuan'])
  })

  it('matches case-insensitive English trigger phrases while ignoring file paths, inline code, and emails', () => {
    const draft = resolveVoiceMentionDraft(
      'ask architect and code reviewer to inspect src/architect/check.ts, `Architect`, and user@architect.com or user@Architect',
      ROSTER
    )

    expect(draft.autoSend).toBe(false)
    expect(draft.text).toBe(
      'ask @Architect and @Code Reviewer to inspect src/architect/check.ts, `Architect`, and user@architect.com or user@Architect'
    )
    expect(draft.mentions.map((mention) => mention.botId)).toEqual(['bot-arch', 'bot-reviewer'])
    for (const mention of draft.mentions) {
      expect(draft.text.slice(mention.start, mention.end)).toBe(`@${mention.name}`)
    }
  })

  it('handles explicit @mentions, spoken 艾特, homophone aliases, longest-match-first, and idempotency', () => {
    const spoken = resolveVoiceMentionDraft(
      '@architect 和 艾特清河 以及 ask Sage Bot 一起评审',
      ROSTER
    )

    expect(spoken.autoSend).toBe(false)
    expect(spoken.text).toBe('@Architect 和 @青禾 以及 ask @Sage Bot 一起评审')
    expect(spoken.mentions.map((mention) => [mention.botId, mention.name])).toEqual([
      ['bot-arch', 'Architect'],
      ['bot-qinghe', '青禾'],
      ['bot-sage-bot', 'Sage Bot']
    ])

    // Re-running on an already resolved draft must be strictly idempotent (never double-prefix `@@`).
    const secondPass = resolveVoiceMentionDraft(spoken.text, ROSTER)
    expect(secondPass).toEqual(spoken)
  })

  it('skips ambiguous duplicate roster names and guards single-character names outside explicit triggers', () => {
    const trickyRoster: VoiceHotwordMember[] = [
      { botId: 'bot-dup-1', name: 'Reviewer' },
      { botId: 'bot-dup-2', name: 'Reviewer' },
      { botId: 'bot-short', name: 'K' }
    ]

    const ambiguous = resolveVoiceMentionDraft('ask Reviewer and keep ok', trickyRoster)
    expect(ambiguous.mentions).toEqual([])
    expect(ambiguous.text).toBe('ask Reviewer and keep ok')

    const explicitShort = resolveVoiceMentionDraft('ask K and @K to verify', trickyRoster)
    expect(explicitShort.text).toBe('ask @K and @K to verify')
    expect(explicitShort.mentions.map((mention) => mention.botId)).toEqual([
      'bot-short',
      'bot-short'
    ])
  })
})
