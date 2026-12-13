import { ENGINEERING_AND_DESIGN_TEAM_PRESETS } from './builtin-team-presets-engineering'
import { AUDIT_RESEARCH_AND_DIRECT_TEAM_PRESETS } from './builtin-team-presets-specialized'
import {
  STATELESS_CRAFTSMAN_BOUNDARIES,
  ZERO_SLOP_DELIVERY_RULES,
  type BuiltinTeamPreset,
  type TeamPresetLocale,
  type TeamPresetSlot
} from './builtin-team-preset-types'
import { serializeStructuredRoleSoul } from './structured-role-soul'

export {
  BUILTIN_TEAM_PRESET_IDS,
  STATELESS_CRAFTSMAN_BOUNDARIES,
  STATELESS_TEAM_NOTICE,
  ZERO_SLOP_DELIVERY_RULES,
  type BuiltinTeamPreset,
  type BuiltinTeamPresetId,
  type LocalizedList,
  type LocalizedText,
  type TeamPresetCategory,
  type TeamPresetLocale,
  type TeamPresetSlot
} from './builtin-team-preset-types'

export const BUILTIN_TEAM_PRESETS: readonly BuiltinTeamPreset[] = [
  ...ENGINEERING_AND_DESIGN_TEAM_PRESETS,
  ...AUDIT_RESEARCH_AND_DIRECT_TEAM_PRESETS
]

export function resolveTeamPresetLocale(locale?: string | null): TeamPresetLocale {
  return locale?.trim().toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

export function getBuiltinTeamPreset(id: string): BuiltinTeamPreset | null {
  return BUILTIN_TEAM_PRESETS.find((preset) => preset.id === id) ?? null
}

export function renderTeamPresetSlotSoul(
  slot: TeamPresetSlot,
  locale: TeamPresetLocale,
  nameOverride?: string
): string {
  return serializeStructuredRoleSoul({
    name: nameOverride?.trim() || slot.defaultName[locale],
    summary: slot.roleSummary[locale],
    specialties: [...slot.specialties[locale]],
    deliveryRules: [...slot.deliveryRules[locale], ...ZERO_SLOP_DELIVERY_RULES[locale]],
    boundaries: [...slot.boundaries[locale], ...STATELESS_CRAFTSMAN_BOUNDARIES[locale]],
    readOnly: slot.readOnly,
    headingLocale: locale
  })
}
