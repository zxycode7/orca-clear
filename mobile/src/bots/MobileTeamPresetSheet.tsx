import { useState } from 'react'
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native'
import { Layers, RefreshCw } from 'lucide-react-native'
import type { BotGroup } from '../../../src/shared/bots/bot-group-schema'
import {
  BUILTIN_TEAM_PRESETS,
  getBuiltinTeamPreset,
  resolveTeamPresetLocale,
  type BuiltinTeamPreset,
  type BuiltinTeamPresetId,
  type TeamPresetCategory,
  type TeamPresetLocale
} from '../../../src/shared/bots/builtin-team-presets'
import {
  summarizeLocalAgentProbes,
  type LocalAgentProbeResult
} from '../../../src/shared/bots/local-agent-probe'
import { BottomDrawer, OptionPager, useOptionPager } from '../components/bottom-drawer/BottomDrawer'
import { useBottomDrawerModalHostBackClaim } from '../components/bottom-drawer/bottom-drawer-modal-host-scope'
import { ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { FilterChip } from '../components/nav-bar/FilterChip'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { useBackClaim } from '../navigation/use-back-claim'
import { randomV4Uuid } from '../platform/random-v4-uuid'
import { feedback, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import { botFailureMessage } from './bot-failure-message'
import { MobileTeamPresetDetail, type MobileTeamPresetSlotOverride } from './MobileTeamPresetDetail'

const PRESET_CATEGORIES: readonly TeamPresetCategory[] = [
  'engineering',
  'design',
  'audit',
  'research',
  'direct'
]

export type MobileTeamPresetSelection = {
  clientMutationId: string
  presetId: BuiltinTeamPresetId
  projectId: string
  locale: TeamPresetLocale
  slotOverrides: MobileTeamPresetSlotOverride[]
}

export type MobileTeamPresetSheetProps = {
  visible: boolean
  projectId: string
  projectName?: string
  probes: readonly LocalAgentProbeResult[]
  probing?: boolean
  onRefreshProbes?: () => void
  onClose: () => void
  onCreated?: (group: BotGroup) => void
  onSubmitPreset: (selection: MobileTeamPresetSelection) => Promise<BotGroup | void>
}

function categoryText(
  category: TeamPresetCategory,
  t: ReturnType<typeof useMobileTranslation>
): string {
  switch (category) {
    case 'engineering':
      return t('teamPresets.category.engineering', 'Engineering')
    case 'design':
      return t('teamPresets.category.design', 'Design')
    case 'audit':
      return t('teamPresets.category.audit', 'Audit')
    case 'research':
      return t('teamPresets.category.research', 'Research')
    case 'direct':
      return t('teamPresets.category.direct', 'Direct')
  }
}

export function MobileTeamPresetSheet({
  visible,
  projectId,
  projectName,
  probes,
  probing = false,
  onRefreshProbes,
  onClose,
  onCreated,
  onSubmitPreset
}: MobileTeamPresetSheetProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const uiLocale = useMobileUiLocale()
  const locale = resolveTeamPresetLocale(uiLocale)

  const [category, setCategory] = useState<TeamPresetCategory | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pager = useOptionPager<BuiltinTeamPresetId>()
  const activePreset = pager.page ? getBuiltinTeamPreset(pager.page) : null

  useBottomDrawerModalHostBackClaim(activePreset ? pager.close : null)
  useBackClaim(
    activePreset
      ? () => {
          pager.close()
          return true
        }
      : null
  )

  const summary = summarizeLocalAgentProbes(probes)
  const filteredPresets = BUILTIN_TEAM_PRESETS.filter(
    (preset) => category === null || preset.category === category
  )

  const handleCreate = async (
    preset: BuiltinTeamPreset,
    slotOverrides: MobileTeamPresetSlotOverride[]
  ) => {
    if (submitting) {
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      const created =
        (await onSubmitPreset({
          clientMutationId: randomV4Uuid(),
          presetId: preset.id,
          projectId,
          locale,
          slotOverrides
        })) ?? undefined
      onClose()
      if (created) {
        onCreated?.(created)
      }
    } catch (cause) {
      setError(botFailureMessage(cause) ?? String(cause))
    } finally {
      setSubmitting(false)
    }
  }

  const main = (
    <View style={styles.page}>
      <SheetHeader
        title={t('teamPresets.pickerTitle', 'Choose a team preset')}
        subtitle={projectName}
        onClose={submitting ? undefined : onClose}
      />

      <View style={styles.probeStrip}>
        <View style={styles.statusRow}>
          <View
            style={[
              styles.signalDot,
              {
                backgroundColor:
                  summary.ready > 0
                    ? colors.agentDone
                    : summary.needsAuth > 0
                      ? colors.statusAmber
                      : colors.statusRed
              }
            ]}
          />
          <Text style={styles.probeSummaryText}>
            {t(
              'onboarding.probeSummary',
              '{{ready}} ready · {{needsAuth}} sign-in · {{missing}} missing',
              { ready: summary.ready, needsAuth: summary.needsAuth, missing: summary.missing }
            )}
          </Text>
        </View>
        {onRefreshProbes ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('onboarding.refreshProbe', 'Re-probe local agents')}
            disabled={probing}
            onPress={onRefreshProbes}
            style={({ pressed }) => [styles.reprobeBtn, pressed && styles.pressed]}
          >
            {probing ? (
              <ActivityIndicator size="small" color={colors.textSecondary} />
            ) : (
              <RefreshCw size={14} color={colors.textSecondary} />
            )}
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.pills}
        contentContainerStyle={styles.pillRow}
      >
        <FilterChip
          label={t('bots.templates.allCategories', 'All')}
          active={category === null}
          onPress={() => setCategory(null)}
        />
        {PRESET_CATEGORIES.map((entry) => (
          <FilterChip
            key={entry}
            label={categoryText(entry, t)}
            active={category === entry}
            onPress={() => setCategory(entry)}
          />
        ))}
      </ScrollView>

      <ScrollView style={styles.page} showsVerticalScrollIndicator={false}>
        <SectionHeader first title={t('teamPresets.builtinHeading', 'Built-in presets')} />
        <ListGroup>
          {filteredPresets.map((preset) => (
            <ListRow
              key={preset.id}
              emphasis="content"
              leading={<Layers size={16} color={colors.textSecondary} />}
              title={preset.name[locale]}
              subtitle={preset.tagline[locale]}
              value={String(preset.slots.length)}
              navigates
              onPress={() => {
                setError(null)
                pager.open(preset.id)
              }}
            />
          ))}
        </ListGroup>
      </ScrollView>
    </View>
  )

  return (
    <BottomDrawer
      visible={visible}
      dismissible={!submitting}
      onClose={onClose}
      onAfterClose={pager.forget}
      fillAvailable
      contentScrollable={false}
      dragContentToDismiss={false}
    >
      <OptionPager
        pager={pager}
        main={main}
        page={
          activePreset ? (
            <MobileTeamPresetDetail
              key={activePreset.id}
              preset={activePreset}
              locale={locale}
              probes={probes}
              submitting={submitting}
              error={error}
              onBack={pager.close}
              onCreate={(overrides) => void handleCreate(activePreset, overrides)}
            />
          ) : null
        }
        fill
      />
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  page: { flex: 1 },
  probeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  signalDot: { width: 7, height: 7, borderRadius: radii.pill },
  probeSummaryText: { ...type.meta, color: colors.textSecondary },
  reprobeBtn: { padding: spacing.xs, borderRadius: radii.mark },
  pressed: { opacity: feedback.pressedOpacity },
  pills: { flexGrow: 0, marginTop: spacing.sm },
  pillRow: { gap: spacing.sm }
}))
