import { useEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Check,
  FileCheck2,
  ListChecks,
  MessageSquareReply,
  ShieldAlert
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { NeedsYouItem } from '../../../../shared/bots/needs-you-feed'

const DEFER_SPINNER_MS = 200

export type NeedsYouDetailActions = {
  onConfirmAgenda?: (item: NeedsYouItem) => void | Promise<void>
  onAnswerClarification?: (item: NeedsYouItem, response: string) => void | Promise<void>
  onOpenEvidence?: (item: NeedsYouItem) => void | Promise<void>
  onJumpToRoom?: (item: NeedsYouItem) => void
}

export type NeedsYouDetailActionBarProps = NeedsYouDetailActions & {
  item: NeedsYouItem
  readOnly: boolean
  replyInputRef?: React.RefObject<HTMLTextAreaElement | null>
}

export function NeedsYouDetailActionBar({
  item,
  readOnly,
  replyInputRef,
  onConfirmAgenda,
  onAnswerClarification,
  onOpenEvidence,
  onJumpToRoom
}: NeedsYouDetailActionBarProps): React.JSX.Element {
  const t = useTranslate()
  const [replyDraft, setReplyDraft] = useState('')
  const [busyAction, setBusyAction] = useState<'primary' | 'secondary' | null>(null)
  const [showSpinner, setShowSpinner] = useState(false)
  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(
    () => () => {
      if (spinnerTimerRef.current !== null) {
        clearTimeout(spinnerTimerRef.current)
      }
    },
    []
  )

  const isMac = typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')
  const isApproval = item.kind === 'clarification-or-approval' && item.promptKind === 'approval'
  const canReply =
    Boolean(onAnswerClarification) && !readOnly && (isApproval || replyDraft.trim().length > 0)

  const runAction = async (
    slot: 'primary' | 'secondary',
    action: () => void | Promise<void>
  ): Promise<void> => {
    if (busyAction !== null) {
      return
    }
    setBusyAction(slot)
    spinnerTimerRef.current = setTimeout(() => setShowSpinner(true), DEFER_SPINNER_MS)
    try {
      await action()
    } finally {
      if (spinnerTimerRef.current !== null) {
        clearTimeout(spinnerTimerRef.current)
        spinnerTimerRef.current = null
      }
      setShowSpinner(false)
      setBusyAction(null)
    }
  }

  const submitClarification = (): void => {
    if (!onAnswerClarification || !canReply) {
      return
    }
    const answer = replyDraft.trim() || (isApproval ? 'Approved' : '')
    void runAction('primary', async () => {
      await onAnswerClarification(item, answer)
      setReplyDraft('')
    })
  }

  const jumpButton = onJumpToRoom ? (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busyAction !== null}
      onClick={() => onJumpToRoom(item)}
    >
      <ArrowUpRight aria-hidden="true" />
      {t('needsYou.jumpToRoom', 'Jump to room')}
    </Button>
  ) : null

  return (
    <section
      aria-label={t('needsYou.actionsHeading', 'Decision')}
      className="mt-auto space-y-3 border-t border-border pt-4"
    >
      {item.kind === 'clarification-or-approval' && (
        <div className="space-y-2.5">
          <Textarea
            ref={replyInputRef}
            value={replyDraft}
            disabled={readOnly || busyAction !== null}
            onChange={(event) => setReplyDraft(event.target.value)}
            onKeyDown={(event) => {
              if (isImeCompositionKeyDown(event)) {
                return
              }
              if (event.key === 'Enter' && (isMac ? event.metaKey : event.ctrlKey)) {
                event.preventDefault()
                submitClarification()
              }
            }}
            placeholder={
              isApproval
                ? t('needsYou.approvalNotePlaceholder', 'Optional note before approving...')
                : t('needsYou.replyPlaceholder', 'Write a concise answer to unblock this run...')
            }
            aria-label={t('needsYou.replyLabel', 'Clarification response')}
            className="min-h-20"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="messenger-primary"
                size="sm"
                disabled={!canReply || busyAction !== null}
                onClick={submitClarification}
              >
                {busyAction === 'primary' && showSpinner ? (
                  <LoadingSpinner className="size-3.5" />
                ) : isApproval ? (
                  <Check aria-hidden="true" />
                ) : (
                  <MessageSquareReply aria-hidden="true" />
                )}
                {isApproval
                  ? t('needsYou.approveAction', 'Approve')
                  : t('needsYou.sendAnswer', 'Send answer')}
              </Button>
              {jumpButton}
            </div>
            {!readOnly && (
              <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                <ShortcutKeyCombo size="compact" keys={[isMac ? '⌘' : 'Ctrl', '↵']} />
                <span>{t('needsYou.submitHint', 'Submit')}</span>
              </span>
            )}
          </div>
        </div>
      )}

      {item.kind === 'agenda-draft' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="messenger-primary"
            size="sm"
            disabled={readOnly || !onConfirmAgenda || busyAction !== null}
            onClick={() =>
              onConfirmAgenda && void runAction('primary', () => onConfirmAgenda(item))
            }
          >
            {busyAction === 'primary' && showSpinner ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <ListChecks aria-hidden="true" />
            )}
            {t('needsYou.confirmAgenda', 'Confirm & dispatch')}
          </Button>
          {jumpButton}
        </div>
      )}

      {item.kind === 'decision-required' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="messenger-primary"
            size="sm"
            disabled={!onJumpToRoom || busyAction !== null}
            onClick={() => onJumpToRoom?.(item)}
          >
            <ShieldAlert aria-hidden="true" />
            {t('needsYou.reviewInRoom', 'Review in room')}
          </Button>
          {item.bundleId && onOpenEvidence && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busyAction !== null}
              onClick={() => void runAction('secondary', () => onOpenEvidence(item))}
            >
              {busyAction === 'secondary' && showSpinner ? (
                <LoadingSpinner className="size-3.5" />
              ) : (
                <FileCheck2 aria-hidden="true" />
              )}
              {t('needsYou.openEvidence', 'Inspect evidence')}
            </Button>
          )}
        </div>
      )}

      {item.kind === 'evidence-ready' && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="messenger-primary"
            size="sm"
            disabled={!onOpenEvidence || busyAction !== null}
            onClick={() => onOpenEvidence && void runAction('primary', () => onOpenEvidence(item))}
          >
            {busyAction === 'primary' && showSpinner ? (
              <LoadingSpinner className="size-3.5" />
            ) : (
              <FileCheck2 aria-hidden="true" />
            )}
            {t('needsYou.open30sReview', 'Open 30s review')}
          </Button>
          {jumpButton}
        </div>
      )}
    </section>
  )
}
