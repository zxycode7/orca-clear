import { useEffect, useRef } from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import type { LucideIcon } from 'lucide-react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { triggerMediumImpact, triggerSelection, triggerSuccess } from '../platform/haptics/haptics'
import { feedback, radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

const AUTO_DISARM_MS = 6000

export type MobileGuardedActionControlProps = {
  tone: 'primary' | 'destructive'
  idleLabel: string
  armedPrompt: string
  confirmLabel: string
  icon: LucideIcon
  armed: boolean
  busy?: boolean
  disabled?: boolean
  onArmChange: (armed: boolean) => void
  onConfirm: () => Promise<void> | void
}

/**
 * Explicit two-step arm -> confirm control that prevents accidental single-tap
 * triggers for irreversible delivery merges and emergency root-task stops.
 */
export function MobileGuardedActionControl({
  tone,
  idleLabel,
  armedPrompt,
  confirmLabel,
  icon: Icon,
  armed,
  busy = false,
  disabled = false,
  onArmChange,
  onConfirm
}: MobileGuardedActionControlProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const disarmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!armed || busy) {
      return undefined
    }
    disarmTimerRef.current = setTimeout(() => {
      onArmChange(false)
    }, AUTO_DISARM_MS)
    return () => {
      if (disarmTimerRef.current !== null) {
        clearTimeout(disarmTimerRef.current)
        disarmTimerRef.current = null
      }
    }
  }, [armed, busy, onArmChange])

  const isDestructive = tone === 'destructive'
  const confirmBg = isDestructive ? colors.statusRed : colors.textPrimary
  const confirmFg = isDestructive ? colors.onStatusRed : colors.bgBase

  if (!armed) {
    const idleFg = isDestructive ? colors.statusRed : colors.bgBase
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={idleLabel}
        accessibilityState={{ disabled: disabled || busy, busy }}
        disabled={disabled || busy}
        onPress={() => {
          triggerSelection()
          onArmChange(true)
        }}
        style={({ pressed }) => [
          styles.idleButton,
          isDestructive ? styles.idleDestructive : styles.idlePrimary,
          (disabled || busy) && styles.disabled,
          pressed && styles.pressed
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={idleFg} />
        ) : (
          <Icon size={16} color={idleFg} strokeWidth={2.1} />
        )}
        <Text
          style={[
            styles.buttonText,
            isDestructive ? styles.idleDestructiveText : styles.idlePrimaryText
          ]}
          numberOfLines={1}
        >
          {idleLabel}
        </Text>
      </Pressable>
    )
  }

  return (
    <View
      style={[
        styles.armedCard,
        isDestructive ? styles.armedCardDestructive : styles.armedCardPrimary
      ]}
    >
      <Text style={styles.armedPrompt}>{armedPrompt}</Text>
      <View style={styles.armedActions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('common.cancel', 'Cancel')}
          disabled={busy}
          onPress={() => onArmChange(false)}
          style={({ pressed }) => [
            styles.cancelButton,
            busy && styles.disabled,
            pressed && styles.pressed
          ]}
        >
          <Text style={styles.cancelText}>{t('common.cancel', 'Cancel')}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={confirmLabel}
          accessibilityState={{ disabled: disabled || busy, busy }}
          disabled={disabled || busy}
          onPress={() => {
            if (isDestructive) {
              triggerMediumImpact()
            } else {
              triggerSuccess()
            }
            onArmChange(false)
            void onConfirm()
          }}
          style={({ pressed }) => [
            styles.confirmButton,
            { backgroundColor: confirmBg },
            (disabled || busy) && styles.disabled,
            pressed && styles.pressed
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={confirmFg} />
          ) : (
            <Icon size={15} color={confirmFg} strokeWidth={2.2} />
          )}
          <Text style={[styles.confirmText, { color: confirmFg }]} numberOfLines={1}>
            {confirmLabel}
          </Text>
        </Pressable>
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  idleButton: {
    minHeight: 46,
    borderRadius: radii.control,
    paddingHorizontal: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm
  },
  idlePrimary: { backgroundColor: colors.textPrimary },
  idlePrimaryText: { color: colors.bgBase },
  idleDestructive: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: colors.statusRed
  },
  idleDestructiveText: { color: colors.statusRed },
  buttonText: { ...type.button },
  armedCard: {
    borderRadius: radii.surface,
    padding: spacing.md,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    gap: spacing.sm
  },
  armedCardPrimary: { borderColor: colors.floatingCardBorder },
  armedCardDestructive: { borderColor: colors.statusRed },
  armedPrompt: { ...type.footnote, color: colors.textPrimary },
  armedActions: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cancelButton: {
    minHeight: 42,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cancelText: { ...type.buttonCompact, color: colors.textSecondary },
  confirmButton: {
    flex: 1,
    minHeight: 42,
    paddingHorizontal: spacing.md,
    borderRadius: radii.control,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs
  },
  confirmText: { ...type.buttonCompact },
  pressed: { opacity: feedback.pressedOpacity },
  disabled: { opacity: feedback.disabledOpacity }
}))
