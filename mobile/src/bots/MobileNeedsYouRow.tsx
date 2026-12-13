import { Pressable, Text, View } from 'react-native'
import { FileCheck2, WifiOff } from 'lucide-react-native'
import type { NeedsYouItem, NeedsYouKind } from '../../../src/shared/bots/needs-you-feed'
import { ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { feedback, radii, spacing, type, type MobilePalette } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

function kindSignalColor(colors: MobilePalette, kind: NeedsYouKind): string {
  switch (kind) {
    case 'clarification-or-approval':
    case 'agenda-draft':
      return colors.statusAmber
    case 'decision-required':
      return colors.statusRed
    case 'evidence-ready':
      return colors.agentDone
  }
}

export type MobileNeedsYouRowProps = {
  item: NeedsYouItem
  kindLabel: string
  readOnly: boolean
  offlineBadge: string
  onSelectItem: (item: NeedsYouItem) => void
  onOpenEvidence?: (item: NeedsYouItem) => void
}

export function MobileNeedsYouRow({
  item,
  kindLabel,
  readOnly,
  offlineBadge,
  onSelectItem,
  onOpenEvidence
}: MobileNeedsYouRowProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const hasSecondaryEvidence =
    Boolean(onOpenEvidence) && item.kind !== 'evidence-ready' && Boolean(item.bundleId)

  const handlePress = () => {
    if (item.kind === 'evidence-ready' && onOpenEvidence) {
      onOpenEvidence(item)
      return
    }
    onSelectItem(item)
  }

  return (
    <ListRow
      emphasis="content"
      leadingAlign="firstLine"
      leading={
        <View style={[styles.signalDot, { backgroundColor: kindSignalColor(colors, item.kind) }]} />
      }
      titlePrefix={`P${item.priority}`}
      title={item.title}
      subtitle={`${item.projectName} · ${item.groupName}`}
      subtitleLines={1}
      navigates
      onPress={handlePress}
      detail={
        <View style={styles.detailBlock}>
          {item.summary ? (
            <Text style={styles.summaryText} numberOfLines={2}>
              {item.summary}
            </Text>
          ) : null}
          <View style={styles.badgeRow}>
            <Text style={styles.kindTag}>{kindLabel}</Text>
            {readOnly ? (
              <View style={styles.offlineChip}>
                <WifiOff size={11} color={colors.textMuted} />
                <Text style={styles.offlineChipText}>{offlineBadge}</Text>
              </View>
            ) : null}
            {hasSecondaryEvidence ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('needsYou.openEvidence', 'Inspect evidence')}
                onPress={() => onOpenEvidence?.(item)}
                style={({ pressed }) => [styles.evidenceChip, pressed && styles.pressed]}
              >
                <FileCheck2 size={11} color={colors.textPrimary} />
                <Text style={styles.evidenceChipText}>
                  {t('needsYou.mobile.evidence', 'Evidence')}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      }
    />
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  signalDot: { width: 8, height: 8, borderRadius: radii.pill },
  detailBlock: { gap: spacing.xs, marginTop: spacing.xxs },
  summaryText: { ...type.footnote, color: colors.textSecondary },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    marginTop: spacing.xxs
  },
  kindTag: {
    ...type.badge,
    color: colors.textSecondary,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  offlineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    backgroundColor: colors.bgRaised,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  offlineChipText: { ...type.badge, color: colors.textMuted },
  evidenceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderColor: colors.floatingCardBorder,
    borderRadius: radii.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2
  },
  evidenceChipText: { ...type.badge, color: colors.textPrimary },
  pressed: { opacity: feedback.pressedOpacity }
}))
