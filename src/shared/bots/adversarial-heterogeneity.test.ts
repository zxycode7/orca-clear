import { describe, expect, it } from 'vitest'
import {
  isHeterogeneousReviewer,
  isPairHeterogeneous,
  normalizeAgentKind,
  recommendAdversarialReviewers,
  resolveModelFamily,
  summarizeAdversarialCoverage
} from './adversarial-heterogeneity'
import { ProjectAgendaSchema } from './project-agenda'

describe('adversarial-heterogeneity', () => {
  it('normalizes agent aliases and resolves model families with model taking priority over wrapper harness', () => {
    expect(normalizeAgentKind('Claude-Code')).toBe('claude')
    expect(normalizeAgentKind('openai-codex')).toBe('codex')
    expect(normalizeAgentKind('qwen-code')).toBe('qwen')
    expect(normalizeAgentKind('ollama')).toBe('local')

    expect(resolveModelFamily('codex')).toBe('openai')
    expect(resolveModelFamily('claude', 'claude-opus-4-6')).toBe('claude')
    expect(resolveModelFamily('antigravity')).toBe('gemini')
    expect(resolveModelFamily('opencode', 'anthropic/claude-3.7-sonnet')).toBe('claude')
    expect(resolveModelFamily('opencode', 'deepseek/deepseek-r1')).toBe('deepseek')
    expect(resolveModelFamily('opencode', 'openai/gpt-5.3-codex')).toBe('openai')
    expect(resolveModelFamily('cursor', 'google/gemini-2.5-pro')).toBe('gemini')
    expect(resolveModelFamily('kimi', 'moonshot-v1-128k')).toBe('kimi')
    expect(resolveModelFamily('qwen-code', 'qwen3-coder')).toBe('qwen')
    expect(resolveModelFamily('grok', 'xai/grok-4')).toBe('grok')
    expect(resolveModelFamily('pi', 'ollama/qwen2.5-coder')).toBe('qwen')
    expect(resolveModelFamily('pi', 'local/custom-gguf')).toBe('local')
  })

  it('distinguishes genuine cross-model heterogeneity from same-model independent checks', () => {
    // Different provider/family -> heterogeneous
    expect(isPairHeterogeneous({ agent: 'claude' }, { agent: 'codex' })).toBe(true)
    expect(isPairHeterogeneous({ agent: 'gemini' }, { agent: 'codex' })).toBe(true)
    expect(
      isPairHeterogeneous(
        { agent: 'opencode', model: 'deepseek-r1' },
        { agent: 'opencode', model: 'claude-sonnet-4-5' }
      )
    ).toBe(true)

    // Same model family across different wrappers -> NOT heterogeneous (honest labeling)
    expect(
      isPairHeterogeneous(
        { agent: 'opencode', model: 'anthropic/claude-sonnet-4-5' },
        { agent: 'claude', model: 'claude-opus-4-6' }
      )
    ).toBe(false)
    expect(isPairHeterogeneous({ agent: 'codex' }, { agent: 'codex', model: 'gpt-5' })).toBe(false)

    // Multi-implementer agendas: heterogeneous only if differing from all write implementers
    const mixedImplementers = [{ agent: 'codex' }, { agent: 'claude' }]
    expect(isHeterogeneousReviewer({ agent: 'gemini' }, mixedImplementers)).toBe(true)
    expect(isHeterogeneousReviewer({ agent: 'claude' }, mixedImplementers)).toBe(false)
    expect(isHeterogeneousReviewer({ agent: 'claude' }, [])).toBe(false)

    const summary = summarizeAdversarialCoverage(
      [{ agent: 'claude' }, { agent: 'gemini' }],
      [{ agent: 'codex' }]
    )
    expect(summary).toEqual({
      perReviewer: [true, true],
      hasHeterogeneousReviewer: true,
      allHeterogeneous: true
    })
  })

  it('recommends heterogeneous read-only non-implementer reviewers with distinct lenses', () => {
    const slots = recommendAdversarialReviewers(
      [
        {
          id: 'dev',
          name: 'Dev',
          agent: 'codex',
          readOnly: false,
          isImplementer: true,
          soul: 'Implement features.'
        },
        {
          id: 'same-qa',
          name: 'QA',
          agent: 'codex',
          readOnly: true,
          soul: 'Verify tests and acceptance.'
        },
        {
          id: 'sec',
          name: 'Security',
          agent: 'gemini',
          readOnly: true,
          soul: 'Audit security permissions and path boundaries.'
        },
        {
          id: 'arch',
          name: 'Architect',
          agent: 'claude',
          model: 'claude-opus-4-6',
          readOnly: true,
          soul: 'Review architecture and edge cases.'
        }
      ],
      [{ agent: 'codex' }],
      2
    )

    expect(slots.map((s) => s.memberId)).toEqual(['sec', 'arch'])
    expect(slots.map((s) => s.lens)).toEqual(['security-reliability', 'architecture-correctness'])
    expect(slots.every((s) => s.heterogeneous)).toBe(true)
  })

  it('keeps ProjectAgendaSchema backward-compatible while validating adversarial-review fields', () => {
    const legacy = ProjectAgendaSchema.parse({
      title: 'Legacy v1 agenda',
      lead: { id: 'lead', name: 'Lead', session: 's-lead' },
      phase: 'working',
      round: 0,
      items: [
        {
          owner: { id: 'dev', name: 'Dev', session: 's-dev' },
          task: 'Build export',
          accept: 'Export works'
        }
      ]
    })
    expect(legacy.adversarial).toBeUndefined()
    expect(legacy.items[0].id).toBe('item-1')

    const adversarialPlan = ProjectAgendaSchema.parse({
      protocolVersion: 2,
      title: 'Cross-model verified release',
      lead: { id: 'lead', name: 'Lead', session: 's-lead' },
      phase: 'adversarial-review',
      round: 0,
      items: [
        {
          owner: { id: 'dev', name: 'Dev', session: 's-dev' },
          task: 'Implement parser',
          accept: 'All unit tests pass'
        }
      ],
      adversarial: {
        enabled: true,
        passIndex: 1,
        reviewers: [
          {
            reviewerId: 'rev-1',
            member: { id: 'sec', name: 'Security', session: 's-sec' },
            lens: 'security-reliability',
            agent: 'claude',
            model: 'claude-opus-4-6',
            heterogeneous: true,
            verdict: 'request-changes'
          }
        ],
        findings: [
          {
            id: 'f-1',
            reviewerId: 'rev-1',
            lens: 'security-reliability',
            severity: 'blocking',
            itemNumber: 1,
            filePath: 'src/parser.ts',
            lineStart: 42,
            lineEnd: 55,
            evidence: 'Unchecked relative path allows parent directory traversal via ../',
            requiredFix: 'Validate path containment against workspace root.'
          }
        ]
      }
    })
    expect(adversarialPlan.phase).toBe('adversarial-review')
    expect(adversarialPlan.adversarial?.findings).toHaveLength(1)
  })
})
