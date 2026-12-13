import { useState } from 'react'
import { Image, ScrollView, Text, View } from 'react-native'
import { Image as ImageIcon } from 'lucide-react-native'
import type { EvidenceVisualProof } from '../../../src/shared/bots/evidence-bundle'
import { MobileSegmentedControl } from '../components/controls/MobileSegmentedControl'
import { SectionHeader } from '../components/list/ListGroup'
import { FilterChip } from '../components/nav-bar/FilterChip'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

type ProofSide = 'after' | 'before'

function isRenderableUri(path: string): boolean {
  return /^(?:data:image\/|https?:\/\/|file:\/\/)/i.test(path)
}

function resolveUri(
  path: string,
  resolveProofUri?: (artifactPath: string) => string | null
): string | null {
  if (resolveProofUri) {
    return resolveProofUri(path)
  }
  return isRenderableUri(path) ? path : null
}

export type MobileEvidenceVisualProofProps = {
  proofs: readonly EvidenceVisualProof[]
  resolveProofUri?: (artifactPath: string) => string | null
}

export function MobileEvidenceVisualProof({
  proofs,
  resolveProofUri
}: MobileEvidenceVisualProofProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [selectedId, setSelectedId] = useState(proofs[0]?.id ?? '')
  const [side, setSide] = useState<ProofSide>('after')
  const [failedUri, setFailedUri] = useState<string | null>(null)

  const active = proofs.find((proof) => proof.id === selectedId) ?? proofs[0]
  if (!active) {
    return null
  }

  const hasBefore = Boolean(active.beforePath)
  const effectiveSide: ProofSide = side === 'before' && hasBefore ? 'before' : 'after'
  const currentPath =
    effectiveSide === 'before' && active.beforePath ? active.beforePath : active.afterPath
  const imageUri = resolveUri(currentPath, resolveProofUri)
  const showImage = Boolean(imageUri && imageUri !== failedUri)

  return (
    <View style={styles.section}>
      <SectionHeader title={t('evidence.visualProof', 'Visual proof')} trailing={active.viewport} />

      {proofs.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.proofPickerRow}
        >
          {proofs.map((proof) => (
            <FilterChip
              key={proof.id}
              label={proof.label}
              active={proof.id === active.id}
              onPress={() => {
                setSelectedId(proof.id)
                setFailedUri(null)
              }}
            />
          ))}
        </ScrollView>
      ) : null}

      <View style={styles.card}>
        {hasBefore ? (
          <MobileSegmentedControl<ProofSide>
            onSheet
            fill
            selected={effectiveSide}
            onSelect={(next) => {
              setSide(next)
              setFailedUri(null)
            }}
            segments={[
              { value: 'before', label: t('evidence.before', 'Before') },
              { value: 'after', label: t('evidence.after', 'After') }
            ]}
          />
        ) : null}

        <View style={styles.frame}>
          {showImage && imageUri ? (
            <Image
              source={{ uri: imageUri }}
              accessibilityLabel={`${active.label} ${effectiveSide}`}
              resizeMode="contain"
              onError={() => setFailedUri(imageUri)}
              style={styles.image}
            />
          ) : (
            <View style={styles.fallback}>
              <ImageIcon size={20} color={colors.textMuted} />
              <Text style={styles.fallbackPath} numberOfLines={2}>
                {currentPath}
              </Text>
            </View>
          )}
        </View>

        <View style={styles.captionRow}>
          <Text style={styles.captionLabel} numberOfLines={1}>
            {active.label}
          </Text>
          <Text style={styles.captionMeta}>
            {effectiveSide === 'before'
              ? t('evidence.before', 'Before')
              : t('evidence.after', 'After')}
          </Text>
        </View>
      </View>
    </View>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  section: { gap: spacing.xs },
  proofPickerRow: { gap: spacing.sm, paddingBottom: spacing.xs },
  card: {
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    padding: spacing.sm,
    gap: spacing.sm
  },
  frame: {
    aspectRatio: 16 / 10,
    borderRadius: radii.control,
    overflow: 'hidden',
    backgroundColor: colors.bgPanel,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  image: { width: '100%', height: '100%' },
  fallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.md,
    gap: spacing.xs
  },
  fallbackPath: { ...type.codeDense, color: colors.textMuted, textAlign: 'center' },
  captionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.xs
  },
  captionLabel: { ...type.meta, flex: 1, color: colors.textSecondary },
  captionMeta: { ...type.badge, color: colors.textMuted }
}))
