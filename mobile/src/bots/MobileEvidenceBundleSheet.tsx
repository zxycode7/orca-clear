import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { GitMerge, OctagonX } from 'lucide-react-native'
import {
  computeEvidenceVerdict,
  type EvidenceBundle,
  type EvidenceRiskFile,
  type EvidenceVerdict
} from '../../../src/shared/bots/evidence-bundle'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { spacing, type } from '../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../theme/themed-styles'
import { botFailureMessage } from './bot-failure-message'
import { MobileEvidenceSummarySections } from './MobileEvidenceSummarySections'
import { MobileEvidenceVisualProof } from './MobileEvidenceVisualProof'
import { MobileGuardedActionControl } from './MobileGuardedActionControl'

export type MobileEvidenceBundleSheetProps = {
  visible: boolean
  bundle: EvidenceBundle | null
  targetBranch?: string
  readOnly?: boolean
  offlineBadge?: string
  onClose: () => void
  onAcceptDelivery?: (bundle: EvidenceBundle) => Promise<void> | void
  onEmergencyStop?: (bundle: EvidenceBundle) => Promise<void> | void
  onSelectRiskFile?: (file: EvidenceRiskFile) => void
  resolveProofUri?: (artifactPath: string) => string | null
}

function resolveVerdict(bundle: EvidenceBundle): EvidenceVerdict {
  const computed = computeEvidenceVerdict(bundle.gateMatrix, bundle.adversarialSummary)
  if (computed === 'blocked' || bundle.verdict === 'blocked') {
    return 'blocked'
  }
  if (computed === 'needs-attention' || bundle.verdict === 'needs-attention') {
    return 'needs-attention'
  }
  return 'ready-to-accept'
}

export function MobileEvidenceBundleSheet({
  visible,
  bundle,
  targetBranch,
  readOnly = false,
  offlineBadge,
  onClose,
  onAcceptDelivery,
  onEmergencyStop,
  onSelectRiskFile,
  resolveProofUri
}: MobileEvidenceBundleSheetProps) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const [armedAction, setArmedAction] = useState<'accept' | 'stop' | null>(null)
  const [busyAction, setBusyAction] = useState<'accept' | 'stop' | null>(null)
  const [error, setError] = useState<string | null>(null)

  const handleGuardedRun = async (
    action: 'accept' | 'stop',
    runner?: (target: EvidenceBundle) => Promise<void> | void
  ) => {
    if (!bundle || !runner || busyAction !== null) {
      return
    }
    setBusyAction(action)
    setError(null)
    try {
      await runner(bundle)
      onClose()
    } catch (cause) {
      setError(botFailureMessage(cause) ?? String(cause))
    } finally {
      setBusyAction(null)
    }
  }

  const verdict = bundle ? resolveVerdict(bundle) : 'needs-attention'
  const isBlocked = verdict === 'blocked'
  const shortSha = bundle?.commitSha ? bundle.commitSha.slice(0, 7).toLowerCase() : null
  const mergeLabel =
    bundle?.workspaceKind === 'folder'
      ? t('evidence.applyToFolder', 'Apply to folder')
      : targetBranch
        ? t('evidence.mergeToBranch', 'Merge to {{branch}}', { branch: targetBranch })
        : t('evidence.mergeToTarget', 'Merge delivery')

  return (
    <BottomDrawer
      visible={visible}
      dismissible={busyAction === null}
      onClose={() => {
        setArmedAction(null)
        onClose()
      }}
      fillAvailable
      contentScrollable={false}
      dragContentToDismiss={false}
    >
      <View style={styles.page}>
        <SheetHeader
          title={t('evidence.mobile.title', '30s Verification')}
          subtitle={[bundle?.branch, shortSha].filter(Boolean).join(' · ') || undefined}
          onClose={busyAction === null ? onClose : undefined}
        />

        {bundle ? (
          <ScrollView
            style={styles.page}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <MobileEvidenceSummarySections
              bundle={bundle}
              verdict={verdict}
              readOnly={readOnly}
              offlineBadge={offlineBadge}
              onSelectRiskFile={onSelectRiskFile}
            />

            {bundle.visualProofs.length > 0 ? (
              <MobileEvidenceVisualProof
                proofs={bundle.visualProofs}
                resolveProofUri={resolveProofUri}
              />
            ) : null}

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            <View style={styles.actionsSection}>
              {onAcceptDelivery ? (
                <MobileGuardedActionControl
                  tone="primary"
                  icon={GitMerge}
                  idleLabel={mergeLabel}
                  armedPrompt={t(
                    'evidence.mobile.armAcceptPrompt',
                    'Confirm applying this verified delivery to the target workspace.'
                  )}
                  confirmLabel={t('evidence.mobile.confirmAccept', 'Confirm delivery')}
                  armed={armedAction === 'accept'}
                  busy={busyAction === 'accept'}
                  disabled={readOnly || isBlocked || busyAction !== null}
                  onArmChange={(next) => setArmedAction(next ? 'accept' : null)}
                  onConfirm={() => handleGuardedRun('accept', onAcceptDelivery)}
                />
              ) : null}

              {onEmergencyStop ? (
                <MobileGuardedActionControl
                  tone="destructive"
                  icon={OctagonX}
                  idleLabel={t('evidence.mobile.emergencyStop', 'Emergency stop root task')}
                  armedPrompt={t(
                    'evidence.mobile.armStopPrompt',
                    'Stops all active agents running under this root task.'
                  )}
                  confirmLabel={t('evidence.mobile.confirmStop', 'Confirm emergency stop')}
                  armed={armedAction === 'stop'}
                  busy={busyAction === 'stop'}
                  disabled={readOnly || busyAction !== null}
                  onArmChange={(next) => setArmedAction(next ? 'stop' : null)}
                  onConfirm={() => handleGuardedRun('stop', onEmergencyStop)}
                />
              ) : null}
            </View>
          </ScrollView>
        ) : null}
      </View>
    </BottomDrawer>
  )
}

const stylesSheet = themedStyleSheet((colors) => ({
  page: { flex: 1 },
  scrollContent: { paddingBottom: spacing.xl, gap: spacing.xs },
  errorText: { ...type.footnote, color: colors.statusRed, marginTop: spacing.sm },
  actionsSection: { marginTop: spacing.lg, gap: spacing.sm }
}))
