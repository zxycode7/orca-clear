import { Text, View } from 'react-native'
import { ShieldCheck, WifiOff } from 'lucide-react-native'
import type {
  EvidenceAdversarialEntry,
  EvidenceBundle,
  EvidenceGateEntry,
  EvidenceRiskFile,
  EvidenceRiskReason,
  EvidenceVerdict
} from '../../../src/shared/bots/evidence-bundle'
import { ListGroup, ListRow, SectionHeader } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { radii, spacing, type, type MobilePalette } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { useMobileColors } from '../theme/use-mobile-color-scheme'

const RISK_REASON_LABELS: Record<EvidenceRiskReason, string> = {
  'schema-change': 'Schema',
  'auth-or-security': 'Auth & security',
  'public-api': 'Public API',
  'large-rewrite': 'Large rewrite',
  'deleted-file': 'Deleted file'
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0 ms'
  }
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`
}

function verdictDotColor(colors: MobilePalette, verdict: EvidenceVerdict): string {
  if (verdict === 'ready-to-accept') {
    return colors.agentDone
  }
  return verdict === 'blocked' ? colors.statusRed : colors.statusAmber
}

function gateDotColor(colors: MobilePalette, status: EvidenceGateEntry['status']): string {
  if (status === 'passed') {
    return colors.agentDone
  }
  return status === 'failed' || status === 'timed-out' ? colors.statusRed : colors.textMuted
}

function adversarialDotColor(colors: MobilePalette, entry: EvidenceAdversarialEntry): string {
  if (entry.blockingCount > 0 || entry.verdict === 'request-changes') {
    return colors.statusRed
  }
  return entry.warningCount > 0 || entry.verdict === 'abstain'
    ? colors.statusAmber
    : colors.agentDone
}

export type MobileEvidenceSummarySectionsProps = {
  bundle: EvidenceBundle
  verdict: EvidenceVerdict
  readOnly: boolean
  offlineBadge?: string
  onSelectRiskFile?: (file: EvidenceRiskFile) => void
}

export function MobileEvidenceSummarySections({
  bundle,
  verdict,
  readOnly,
  offlineBadge,
  onSelectRiskFile
}: MobileEvidenceSummarySectionsProps) {
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const isBlocked = verdict === 'blocked'
  const passedGates = bundle.gateMatrix.filter((gate) => gate.status === 'passed').length

  return (
    <>
      <View style={styles.verdictCard}>
        <View style={styles.verdictTopRow}>
          <View style={[styles.signalDot, { backgroundColor: verdictDotColor(colors, verdict) }]} />
          <Text style={styles.verdictTitle}>
            {verdict === 'ready-to-accept'
              ? t('evidence.verdict.ready', 'Ready to accept')
              : verdict === 'blocked'
                ? t('evidence.verdict.blocked', 'Blocked')
                : t('evidence.verdict.attention', 'Needs attention')}
          </Text>
          <Text style={styles.gateCounter}>{`${passedGates}/${bundle.gateMatrix.length}`}</Text>
        </View>

        <View style={styles.statsRow}>
          <Text style={styles.statMono}>
            {t('evidence.stats.files', '{{count}} files', {
              count: bundle.changeStats.filesChanged
            })}
          </Text>
          <Text style={[styles.statMono, { color: colors.gitDecorationAdded }]}>
            {`+${bundle.changeStats.additions}`}
          </Text>
          <Text style={[styles.statMono, { color: colors.gitDecorationDeleted }]}>
            {`-${bundle.changeStats.deletions}`}
          </Text>
        </View>

        {readOnly ? (
          <View style={styles.noticeRow}>
            <WifiOff size={13} color={colors.textMuted} />
            <Text style={styles.noticeText}>
              {offlineBadge ?? t('needsYou.offlineBadge', 'Host offline · view only')}
            </Text>
          </View>
        ) : null}

        {isBlocked ? (
          <View style={styles.noticeRow}>
            <View style={[styles.smallDot, { backgroundColor: colors.statusRed }]} />
            <Text style={styles.noticeText}>
              {t('evidence.blockedReason', 'Acceptance disabled until blockers are resolved')}
            </Text>
          </View>
        ) : null}
      </View>

      <SectionHeader
        title={t('evidence.gateMatrix', 'Verification gates')}
        count={bundle.gateMatrix.length}
      />
      <ListGroup>
        {bundle.gateMatrix.map((gate) => (
          <ListRow
            key={`${gate.itemNumber}-${gate.gateId ?? gate.gateLabel}`}
            leading={
              <View
                style={[styles.smallDot, { backgroundColor: gateDotColor(colors, gate.status) }]}
              />
            }
            titlePrefix={`#${gate.itemNumber}`}
            title={gate.gateLabel}
            subtitle={
              gate.exitCode !== undefined && gate.exitCode !== 0
                ? `exit ${gate.exitCode}`
                : gate.required === false
                  ? t('evidence.optional', 'optional')
                  : undefined
            }
            subtitleColor={
              gate.exitCode !== undefined && gate.exitCode !== 0
                ? colors.statusRed
                : colors.textMuted
            }
            value={formatDuration(gate.durationMs)}
          />
        ))}
      </ListGroup>

      {bundle.adversarialSummary && bundle.adversarialSummary.length > 0 ? (
        <>
          <SectionHeader
            title={t('evidence.adversarial.heading', 'Adversarial review')}
            count={bundle.adversarialSummary.length}
          />
          <View style={styles.chipWrap}>
            {bundle.adversarialSummary.map((entry) => (
              <View
                key={`${entry.reviewerName}-${entry.lens}-${entry.agent}`}
                style={styles.reviewChip}
              >
                <View
                  style={[styles.smallDot, { backgroundColor: adversarialDotColor(colors, entry) }]}
                />
                <Text style={styles.reviewName}>{entry.reviewerName}</Text>
                <ShieldCheck size={12} color={colors.textMuted} />
                <Text style={styles.reviewMeta}>
                  {`${entry.heterogeneous ? 'Cross-model' : 'Same-family'} · ${entry.blockingCount}B ${entry.warningCount}W`}
                </Text>
              </View>
            ))}
          </View>
        </>
      ) : null}

      {bundle.riskSpotlight.length > 0 ? (
        <>
          <SectionHeader
            title={t('evidence.riskSpotlight', 'High-risk files')}
            count={bundle.riskSpotlight.length}
          />
          <ListGroup>
            {bundle.riskSpotlight.map((file) => (
              <ListRow
                key={file.path}
                emphasis="content"
                title={file.path}
                titleEllipsis="middle"
                subtitle={file.reasons.map((reason) => RISK_REASON_LABELS[reason]).join(' · ')}
                value={`+${file.additions} -${file.deletions}`}
                navigates={Boolean(onSelectRiskFile)}
                onPress={onSelectRiskFile ? () => onSelectRiskFile(file) : undefined}
              />
            ))}
          </ListGroup>
        </>
      ) : null}
    </>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  verdictCard: {
    marginTop: spacing.xs,
    padding: spacing.md,
    borderRadius: radii.surface,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle,
    gap: spacing.sm
  },
  verdictTopRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  signalDot: { width: 8, height: 8, borderRadius: radii.pill },
  smallDot: { width: 7, height: 7, borderRadius: radii.pill },
  verdictTitle: { ...type.sectionHeader, flex: 1, color: colors.textPrimary },
  gateCounter: { ...type.codeDense, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  statsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  statMono: { ...type.codeDense, color: colors.textSecondary, fontVariant: ['tabular-nums'] },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsm,
    borderRadius: radii.control,
    backgroundColor: colors.bgPanel
  },
  noticeText: { ...type.footnote, flex: 1, color: colors.textSecondary },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  reviewChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xsm,
    borderRadius: radii.control,
    backgroundColor: colors.sheetGroup,
    borderWidth: 1,
    borderColor: colors.borderSubtle
  },
  reviewName: { ...type.badge, color: colors.textPrimary },
  reviewMeta: { ...type.meta, color: colors.textSecondary }
}))
