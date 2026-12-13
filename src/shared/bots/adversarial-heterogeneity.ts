import type { AdversarialLens } from './project-agenda-adversarial-schema'

export type ModelFamily =
  | 'claude'
  | 'openai'
  | 'gemini'
  | 'deepseek'
  | 'kimi'
  | 'qwen'
  | 'grok'
  | 'glm'
  | 'minimax'
  | 'mistral'
  | 'llama'
  | 'local'
  | 'unknown'

export type AgentModelIdentity = {
  agent: string
  model?: string | null
}

export type NormalizedAgentModel = {
  agent: string
  model?: string
  family: ModelFamily
}

const AGENT_ALIASES: Readonly<Record<string, string>> = {
  'claude-code': 'claude',
  anthropic: 'claude',
  'openai-codex': 'codex',
  openai: 'codex',
  'gemini-cli': 'gemini',
  google: 'gemini',
  'deepseek-cli': 'deepseek',
  'kimi-cli': 'kimi',
  moonshot: 'kimi',
  'qwen-code': 'qwen',
  xai: 'grok',
  opencode2: 'opencode',
  ollama: 'local',
  lmstudio: 'local',
  vllm: 'local',
  'llama.cpp': 'local'
}

const AGENT_DEFAULT_FAMILIES: Readonly<Record<string, ModelFamily>> = {
  claude: 'claude',
  codex: 'openai',
  gemini: 'gemini',
  antigravity: 'gemini',
  deepseek: 'deepseek',
  kimi: 'kimi',
  qwen: 'qwen',
  grok: 'grok',
  local: 'local'
}

const MODEL_FAMILY_PATTERNS: readonly (readonly [RegExp, ModelFamily])[] = [
  [/(^|[/:_\s.-])(claude|anthropic|sonnet|opus|haiku)([/:_\s.-]|\d|$)/i, 'claude'],
  [/(^|[/:_\s.-])(gpt|codex|openai|chatgpt|o1|o3|o4)([/:_\s.-]|\d|$)/i, 'openai'],
  [/(^|[/:_\s.-])(gemini|google|gemma)([/:_\s.-]|\d|$)/i, 'gemini'],
  [/(^|[/:_\s.-])(deepseek)([/:_\s.-]|\d|$)/i, 'deepseek'],
  [/(^|[/:_\s.-])(kimi|moonshot)([/:_\s.-]|\d|$)/i, 'kimi'],
  [/(^|[/:_\s.-])(qwen|qwq|tongyi)([/:_\s.-]|\d|$)/i, 'qwen'],
  [/(^|[/:_\s.-])(grok|xai)([/:_\s.-]|\d|$)/i, 'grok'],
  [/(^|[/:_\s.-])(glm|zhipu|chatglm)([/:_\s.-]|\d|$)/i, 'glm'],
  [/(^|[/:_\s.-])(minimax|abab)([/:_\s.-]|\d|$)/i, 'minimax'],
  [/(^|[/:_\s.-])(mistral|mixtral|codestral|devstral)([/:_\s.-]|\d|$)/i, 'mistral'],
  [/(^|[/:_\s.-])(llama|meta-llama)([/:_\s.-]|\d|$)/i, 'llama'],
  [/(^|[/:_\s.-])(ollama|lmstudio|local|vllm|mlx|gguf)([/:_\s.-]|\d|$)/i, 'local']
]

export function normalizeAgentKind(agent: string): string {
  const cleaned = agent.trim().toLowerCase()
  return AGENT_ALIASES[cleaned] ?? cleaned
}

export function resolveModelFamily(agent: string, model?: string | null): ModelFamily {
  const trimmedModel = model?.trim()
  if (trimmedModel) {
    for (const [pattern, family] of MODEL_FAMILY_PATTERNS) {
      if (pattern.test(trimmedModel)) {
        return family
      }
    }
  }
  const normalizedAgent = normalizeAgentKind(agent)
  return AGENT_DEFAULT_FAMILIES[normalizedAgent] ?? 'unknown'
}

export function normalizeAgentModel(identity: AgentModelIdentity): NormalizedAgentModel {
  const agent = normalizeAgentKind(identity.agent)
  const model = identity.model?.trim() || undefined
  return {
    agent,
    ...(model ? { model } : {}),
    family: resolveModelFamily(agent, model)
  }
}

/** True when two runs use genuinely different model families, or different CLI harnesses when family is unknown. */
export function isPairHeterogeneous(
  reviewer: AgentModelIdentity,
  implementer: AgentModelIdentity
): boolean {
  const rev = normalizeAgentModel(reviewer)
  const imp = normalizeAgentModel(implementer)
  if (rev.family !== 'unknown' && imp.family !== 'unknown') {
    return rev.family !== imp.family
  }
  return rev.agent !== imp.agent
}

/** Honest heterogeneity check: true only when the reviewer differs from every write-item implementer. */
export function isHeterogeneousReviewer(
  reviewer: AgentModelIdentity,
  implementers: readonly AgentModelIdentity[]
): boolean {
  if (implementers.length === 0) {
    return false
  }
  return implementers.every((implementer) => isPairHeterogeneous(reviewer, implementer))
}

export function summarizeAdversarialCoverage(
  reviewers: readonly AgentModelIdentity[],
  implementers: readonly AgentModelIdentity[]
): {
  perReviewer: boolean[]
  hasHeterogeneousReviewer: boolean
  allHeterogeneous: boolean
} {
  const perReviewer = reviewers.map((reviewer) => isHeterogeneousReviewer(reviewer, implementers))
  return {
    perReviewer,
    hasHeterogeneousReviewer: perReviewer.some(Boolean),
    allHeterogeneous: perReviewer.length > 0 && perReviewer.every(Boolean)
  }
}

export type ReviewerCandidate = {
  id: string
  name: string
  agent: string
  model?: string | null
  readOnly?: boolean
  soul?: string
  isImplementer?: boolean
}

export type RecommendedReviewerSlot = {
  memberId: string
  lens: AdversarialLens
  heterogeneous: boolean
  agent: string
  model?: string
}

const DEFAULT_LENS_ORDER: readonly AdversarialLens[] = [
  'architecture-correctness',
  'security-reliability',
  'spec-and-tests',
  'visual-ux'
]

function inferPreferredLens(
  soul: string | undefined,
  used: ReadonlySet<AdversarialLens>
): AdversarialLens {
  const text = (soul ?? '').toLowerCase()
  const preferred: AdversarialLens[] = []
  if (/(security|audit|auth|permission|reliability|safe|\u5B89\u5168|\u6743\u9650)/.test(text)) {
    preferred.push('security-reliability')
  }
  if (/(test|qa|verify|spec|acceptance|\u6D4B\u8BD5|\u9A8C\u6536)/.test(text)) {
    preferred.push('spec-and-tests')
  }
  if (/(ui|ux|design|visual|a11y|css|\u8BBE\u8BA1|\u89C6\u89C9|\u4EA4\u4E92)/.test(text)) {
    preferred.push('visual-ux')
  }
  if (/(arch|review|correct|refactor|code|\u67B6\u6784|\u5BA1\u67E5)/.test(text)) {
    preferred.push('architecture-correctness')
  }
  for (const lens of [...preferred, ...DEFAULT_LENS_ORDER]) {
    if (!used.has(lens)) {
      return lens
    }
  }
  return DEFAULT_LENS_ORDER[0]
}

export function recommendAdversarialReviewers(
  candidates: readonly ReviewerCandidate[],
  implementers: readonly AgentModelIdentity[],
  maxReviewers = 2
): RecommendedReviewerSlot[] {
  const limit = Math.max(0, Math.min(3, maxReviewers))
  if (limit === 0 || candidates.length === 0) {
    return []
  }
  const scored = candidates.map((candidate, index) => {
    const heterogeneous = isHeterogeneousReviewer(candidate, implementers)
    const score =
      (heterogeneous ? 8 : 0) + (!candidate.isImplementer ? 4 : 0) + (candidate.readOnly ? 2 : 0)
    return { candidate, heterogeneous, score, index }
  })
  scored.sort((a, b) => b.score - a.score || a.index - b.index)

  const usedLenses = new Set<AdversarialLens>()
  const picked: RecommendedReviewerSlot[] = []
  for (const entry of scored.slice(0, limit)) {
    const lens = inferPreferredLens(entry.candidate.soul, usedLenses)
    usedLenses.add(lens)
    const model = entry.candidate.model?.trim() || undefined
    picked.push({
      memberId: entry.candidate.id,
      lens,
      heterogeneous: entry.heterogeneous,
      agent: entry.candidate.agent,
      ...(model ? { model } : {})
    })
  }
  return picked
}
