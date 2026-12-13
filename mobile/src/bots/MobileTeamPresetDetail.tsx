import { useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { ShieldCheck } from 'lucide-react-native'
import type { BotAgent } from '../../../src/shared/bot-types'
import {
  STATELESS_TEAM_NOTICE,
  type BuiltinTeamPreset,
  type TeamPresetLocale
} from '../../../src/shared/bots/builtin-team-presets'
import type { LocalAgentProbeResult } from '../../../src/shared/bots/local-agent-probe'
import {
  bindTeamPresetSlots,
  type BoundTeamPresetSlot,
  type SlotBindingOverrides
} from '../../../src/shared/bots/team-preset-slot-binding'
import { LIST_ROW_PADDING, ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { SheetPrimaryButton } from '../components/sheets/SheetPrimaryButton'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { feedback, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

export type MobileTeamPresetSlotOverride = {
  slotId: string
  agent?: BotAgent
  readOnly?: boolean
}

export function MobileTeamPresetDetail({
  preset,
  locale,
  probes,
  submitting,
  error,
  onBack,
  onCreate
}: {
  preset: BuiltinTeamPreset
  locale: TeamPresetLocale
  probes: readonly LocalAgentProbeResult[]
  submitting: boolean
  error: string | null
  onBack: () => void
  onCreate: (overrides: MobileTeamPresetSlotOverride[]) => void
}) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [agentOverrides, setAgentOverrides] = useState<Partial<Record<string, BotAgent>>>({})
  const [readOnlyOverrides, setReadOnlyOverrides] = useState<Partial<Record<string, boolean>>>({})

  const bindingOverrides: Record<string, { agent: BotAgent }> = {}
  for (const slot of preset.slots) {
    const chosen = agentOverrides[slot.slotId]
    if (chosen) {
      bindingOverrides[slot.slotId] = { agent: chosen }
    }
  }
  const plan = bindTeamPresetSlots(preset.slots, probes, {
    overrides: bindingOverrides as SlotBindingOverrides
  })
  const bindingBySlot = new Map<string, BoundTeamPresetSlot>(
    plan.status === 'ready'
      ? plan.bindings.map((binding) => [binding.slotId, binding] as const)
      : []
  )
  const dotColor =
    plan.status === 'blocked'
      ? colors.statusRed
      : plan.guidanceCode === 'heterogeneous-ready'
        ? colors.agentDone
        : colors.statusAmber
  const coverageLabel =
    plan.status === 'blocked'
      ? t('teamPresets.status.blocked', 'No ready agents')
      : plan.guidanceCode === 'heterogeneous-ready'
        ? t('teamPresets.status.heterogeneous', 'Heterogeneous · {{count}} agents', {
            count: plan.heterogeneousCoverage.distinctAssignedAgents
          })
        : plan.guidanceCode === 'single-ready-agent'
          ? t('teamPresets.status.singleFallback', 'Single-agent fallback')
          : t('teamPresets.status.partialHeterogeneous', 'Cross-model {{done}}/{{total}}', {
              done: plan.heterogeneousCoverage.satisfiedPairs,
              total: plan.heterogeneousCoverage.requestedPairs
            })

  const cycleSlotAgent = (slotId: string, currentAgent: BotAgent) => {
    if (plan.readyAgents.length <= 1) {
      return
    }
    const index = plan.readyAgents.findIndex((entry) => entry.agent === currentAgent)
    const next = plan.readyAgents[(index + 1) % plan.readyAgents.length]
    if (next) {
      setAgentOverrides((prev) => ({ ...prev, [slotId]: next.agent }))
    }
  }

  const handleSubmit = () => {
    const overrides: MobileTeamPresetSlotOverride[] = preset.slots.flatMap((slot) => {
      const agent = agentOverrides[slot.slotId]
      const readOnly = readOnlyOverrides[slot.slotId]
      if (agent === undefined && readOnly === undefined) {
        return []
      }
      return [
        {
          slotId: slot.slotId,
          ...(agent ? { agent } : {}),
          ...(readOnly !== undefined ? { readOnly } : {})
        }
      ]
    })
    onCreate(overrides)
  }

  return (
    <View style={styles.page}>
      <SheetHeader
        title={preset.name[locale]}
        subtitle={preset.tagline[locale]}
        onBack={{
          label: t('teamPresets.backToPresets', 'Back to presets'),
          onPress: onBack,
          disabled: submitting
        }}
      />
      <ScrollView style={styles.page} showsVerticalScrollIndicator={false}>
        <View style={styles.statusCard}>
          <View style={styles.statusTitleRow}>
            <View style={[styles.signalDot, { backgroundColor: dotColor }]} />
            <Text style={styles.statusTitle}>{coverageLabel}</Text>
          </View>
          <Text style={styles.statusBody}>{plan.guidance[locale]}</Text>
        </View>

        <SectionHeader
          title={t('teamPresets.rolesHeading', 'Roles & bindings')}
          count={preset.slots.length}
          trailing={
            plan.readyAgents.length > 1 ? t('teamPresets.tapToSwitch', 'Tap to switch') : undefined
          }
        />
        <ListGroup>
          {preset.slots.map((slot) => {
            const binding = bindingBySlot.get(slot.slotId)
            const readOnly = readOnlyOverrides[slot.slotId] ?? slot.readOnly
            return (
              <ListRow
                key={slot.slotId}
                emphasis="content"
                title={slot.defaultName[locale]}
                subtitle={slot.roleSummary[locale]}
                subtitleLines={2}
                picker={Boolean(binding && plan.readyAgents.length > 1)}
                value={binding?.displayName ?? t('teamPresets.unassigned', 'Unavailable')}
                disabled={submitting || !binding}
                onPress={binding ? () => cycleSlotAgent(slot.slotId, binding.agent) : undefined}
                detail={
                  <View style={styles.slotMetaRow}>
                    {slot.isLead ? (
                      <Text style={styles.slotBadge}>{t('teamPresets.leadBadge', 'Lead')}</Text>
                    ) : null}
                    <Pressable
                      accessibilityRole="switch"
                      accessibilityState={{ checked: readOnly }}
                      disabled={submitting}
                      onPress={() =>
                        setReadOnlyOverrides((prev) => ({ ...prev, [slot.slotId]: !readOnly }))
                      }
                      style={({ pressed }) => [
                        styles.readOnlyToggle,
                        readOnly && styles.readOnlyToggleActive,
                        pressed && styles.pressed
                      ]}
                    >
                      <Text
                        style={[
                          styles.readOnlyToggleText,
                          readOnly && styles.readOnlyToggleTextActive
                        ]}
                      >
                        {readOnly
                          ? t('teamPresets.readOnly', 'Read-only')
                          : t('teamPresets.readWrite', 'Read & write')}
                      </Text>
                    </Pressable>
                  </View>
                }
              />
            )
          })}
        </ListGroup>

        <View style={styles.noticeRow}>
          <ShieldCheck size={14} color={colors.textMuted} />
          <Text style={styles.noticeText}>{STATELESS_TEAM_NOTICE[locale]}</Text>
        </View>

        {error ? <Text style={styles.errorText}>{error}</Text> : null}

        <View style={styles.ctaWrap}>
          <SheetPrimaryButton
            label={
              preset.conversationKind === 'direct'
                ? t('teamPresets.createDirect', 'Create direct chat')
                : t('teamPresets.createTeam', 'Create team')
            }
            disabled={submitting || plan.status === 'blocked'}
            busy={submitting}
            onPress={handleSubmit}
          />
        </View>
      </ScrollView>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  page: { flex: 1, backgroundColor: colors.sheetSurface },
  statusCard: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: spacing.xs
  },
  statusTitleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  signalDot: { width: 7, height: 7, borderRadius: radii.pill },
  statusTitle: { ...type.sectionHeader, color: colors.textPrimary },
  statusBody: { ...type.footnote, color: colors.textSecondary },
  slotMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xs
  },
  slotBadge: {
    ...type.badge,
    color: colors.textSecondary,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  readOnlyToggle: {
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  readOnlyToggleActive: {
    backgroundColor: colors.translucentFill,
    borderColor: colors.textSecondary
  },
  readOnlyToggleText: { ...type.badge, color: colors.textMuted },
  readOnlyToggleTextActive: { color: colors.textPrimary },
  pressed: { opacity: feedback.pressedOpacity },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.sm,
    marginTop: spacing.md,
    paddingHorizontal: LIST_ROW_PADDING
  },
  noticeText: { ...type.footnote, flex: 1, color: colors.textMuted },
  errorText: {
    ...type.footnote,
    color: colors.statusRed,
    marginTop: spacing.sm,
    paddingHorizontal: LIST_ROW_PADDING
  },
  ctaWrap: { marginTop: spacing.lg, marginBottom: spacing.md }
}))
