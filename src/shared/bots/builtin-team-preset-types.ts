import type { AgentCapabilityTag } from './local-agent-probe'
import type { StructuredRoleLocale } from './structured-role-soul'

export type TeamPresetLocale = StructuredRoleLocale

export type LocalizedText = {
  zh: string
  en: string
}

export type LocalizedList = {
  zh: readonly string[]
  en: readonly string[]
}

export const BUILTIN_TEAM_PRESET_IDS = [
  'hardcore-engineering',
  'solo-fullstack-blitz',
  'product-design-studio',
  'readonly-code-audit',
  'research-and-docs',
  'minimal-direct-pair'
] as const

export type BuiltinTeamPresetId = (typeof BUILTIN_TEAM_PRESET_IDS)[number]

export type TeamPresetCategory = 'engineering' | 'design' | 'audit' | 'research' | 'direct'

export type TeamPresetSlot = {
  slotId: string
  defaultNameKey: string
  roleSummaryKey: string
  soulTemplateKey: string
  defaultName: LocalizedText
  roleSummary: LocalizedText
  specialties: LocalizedList
  deliveryRules: LocalizedList
  boundaries: LocalizedList
  readOnly: boolean
  isLead?: boolean
  preferredCapabilities: readonly AgentCapabilityTag[]
  preferDifferentProviderFrom?: string
}

export type BuiltinTeamPreset = {
  id: BuiltinTeamPresetId
  category: TeamPresetCategory
  conversationKind: 'task' | 'direct'
  name: LocalizedText
  tagline: LocalizedText
  description: LocalizedText
  slots: readonly TeamPresetSlot[]
}

export const STATELESS_TEAM_NOTICE: LocalizedText = {
  zh: '成员不保存跨群长期记忆，每次接单按需读取本项目文件与当前群公开历史。',
  en: 'Members hold no cross-room long-term memory; each turn reads current project files and this room’s public history on demand.'
}

export const ZERO_SLOP_DELIVERY_RULES: LocalizedList = {
  zh: [
    '结论与实证先行：首句直接交代状态，紧接列出改动文件、实际执行的检查命令与真实结果。',
    '严禁奉承开场白、情绪化修辞、装饰性 emoji 或未实测却宣称通过的陈述；未验证项必须明确标出。'
  ],
  en: [
    'Lead with conclusion and evidence: state the outcome first, then cite touched files, commands run, and real outputs.',
    'No filler praise, no decorative emojis, and no unverified pass claims; mark any unverified path explicitly.'
  ]
}

export const STATELESS_CRAFTSMAN_BOUNDARIES: LocalizedList = {
  zh: [
    '无状态工匠纪律：先读项目现有规范再行动，不依赖也不写入跨群长期记忆。',
    '保持代码库整洁：严禁制造 helpers/utils 垃圾桶文件或残留临时产物。'
  ],
  en: [
    'Stateless discipline: inspect project conventions and room history on demand; never rely on or write cross-room memory.',
    'Keep the workspace clean: never introduce vague helpers/utils dumping grounds or leave stray temporary files.'
  ]
}

export function makeTeamPresetSlot(
  presetId: BuiltinTeamPresetId,
  slot: Omit<TeamPresetSlot, 'defaultNameKey' | 'roleSummaryKey' | 'soulTemplateKey'>
): TeamPresetSlot {
  const prefix = `teamPresets.${presetId}.slots.${slot.slotId}`
  return {
    ...slot,
    defaultNameKey: `${prefix}.name`,
    roleSummaryKey: `${prefix}.summary`,
    soulTemplateKey: `${prefix}.soul`
  }
}
