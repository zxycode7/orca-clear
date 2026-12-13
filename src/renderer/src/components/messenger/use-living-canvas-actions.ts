import { useCallback } from 'react'
import { toast } from 'sonner'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { callBotRpc } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import type { EvidenceBundle, EvidenceRiskFile } from '../../../../shared/bots/evidence-bundle'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import type { AnnotationBatchSendPayload } from './AnnotationTray'
import type { ConversationInspectorPage } from './conversation-inspector-context'

export function useLivingCanvasActions({
  group,
  threadId,
  selectPage
}: {
  group: BotGroup
  threadId?: string
  selectPage?: ((page: ConversationInspectorPage | null) => void) | null
}) {
  const t = useTranslate()

  const acceptEvidence = useCallback(
    async (bundle: EvidenceBundle) => {
      try {
        await callBotRpc(group, 'bots.groups.evidence.accept', {
          groupId: group.id,
          bundleId: bundle.bundleId
        })
        toast.success(
          bundle.workspaceKind === 'git'
            ? t('evidence.mergedToast', 'Merged delivery into target branch.')
            : t('evidence.appliedToast', 'Applied delivery files to workspace folder.')
        )
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [group, t]
  )

  const exportEvidence = useCallback(
    async (bundle: EvidenceBundle) => {
      try {
        const result = await callBotRpc<{ path: string }>(
          group,
          'bots.groups.evidence.exportHtml',
          { groupId: group.id, bundleId: bundle.bundleId, format: 'html' }
        )
        toast.success(t('evidence.exportedToast', 'Exported offline report: {{path}}', result))
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [group, t]
  )

  const requestRework = useCallback(
    async (bundle: EvidenceBundle) => {
      try {
        await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
          groupId: group.id,
          threadId,
          revision: group.revision,
          messageId: createNonSecureContextUuid(),
          text: t(
            'evidence.reworkMessage',
            'Requesting rework on evidence bundle {{id}}. Resolve failing checks or review findings before re-submitting.',
            { id: bundle.commitSha ? bundle.commitSha.slice(0, 7) : bundle.bundleId }
          )
        })
        toast.success(t('evidence.reworkSent', 'Rework request posted to chat.'))
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [group, threadId, t]
  )

  const openRiskFile = useCallback(
    (riskFile: EvidenceRiskFile) => {
      const match = useAppStore.getState().openFiles.find((open) => open.commitCompare)
      if (match) {
        selectPage?.({ kind: 'commit', fileId: match.id, path: riskFile.path })
        return
      }
      toast.info(riskFile.path)
    },
    [selectPage]
  )

  const sendAnnotations = useCallback(
    async (payload: AnnotationBatchSendPayload) => {
      try {
        await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
          groupId: group.id,
          threadId,
          revision: group.revision,
          messageId: createNonSecureContextUuid(),
          text: payload.message
        })
      } catch (error) {
        toast.error(botErrorText(error))
        throw error
      }
    },
    [group, threadId]
  )

  return {
    acceptEvidence,
    exportEvidence,
    requestRework,
    openRiskFile,
    sendAnnotations
  }
}
