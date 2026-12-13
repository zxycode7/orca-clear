import { CornerDownLeft, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { VoiceMentionDraft } from '../../../../shared/bots/voice-hotwords'

export type ResolvedVoiceRecipient = {
  botId: string
  name: string
}

export type VoiceMentionDraftTrayProps = {
  draft: VoiceMentionDraft
  recipients: readonly ResolvedVoiceRecipient[]
  listening: boolean
  disabled: boolean
  submitting: boolean
  showSpinner: boolean
  canSubmit: boolean
  onTextChange: (nextText: string) => void
  onRemoveRecipient: (botId: string) => void
  onDiscard: () => void
  onSubmit: () => void
}

export function VoiceMentionDraftTray({
  draft,
  recipients,
  listening,
  disabled,
  submitting,
  showSpinner,
  canSubmit,
  onTextChange,
  onRemoveRecipient,
  onDiscard,
  onSubmit
}: VoiceMentionDraftTrayProps): React.JSX.Element {
  const t = useTranslate()
  const hasDraft = draft.text.trim().length > 0

  return (
    <div className="space-y-2.5 border-t border-border px-3 py-2.5">
      {recipients.length > 0 && (
        <div
          role="list"
          aria-label={t('voice.matchedRecipients', 'Resolved member mentions')}
          className="flex flex-wrap items-center gap-1.5"
        >
          {recipients.map((member) => (
            <span
              key={member.botId}
              role="listitem"
              className="inline-flex h-6 items-center gap-1 rounded-full border border-border bg-secondary px-2 font-mono text-2xs font-medium text-secondary-foreground"
            >
              <span>@{member.name}</span>
              <button
                type="button"
                disabled={listening || submitting}
                aria-label={t('voice.removeMention', 'Remove @{{name}}', { name: member.name })}
                onClick={() => onRemoveRecipient(member.botId)}
                className="grid size-3.5 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
              >
                <X aria-hidden="true" className="size-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      {listening ? (
        <div
          role="status"
          aria-live="polite"
          className="min-h-12 rounded-md border border-border bg-muted/35 px-3 py-2 text-sm text-foreground/90"
        >
          {draft.text || (
            <span className="text-muted-foreground">
              {t('voice.listeningPrompt', 'Speak a command or name a member...')}
            </span>
          )}
        </div>
      ) : (
        <Textarea
          value={draft.text}
          disabled={disabled || submitting}
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (isImeCompositionKeyDown(event)) {
              return
            }
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              onSubmit()
            }
          }}
          placeholder={t('voice.draftPlaceholder', 'Review voice draft before sending...')}
          aria-label={t('voice.draftLabel', 'Voice command draft')}
          className="min-h-14"
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
          <span className="truncate font-mono tabular-nums text-foreground/85">
            {recipients.length > 0
              ? t('voice.recipientsSummary', 'To {{names}} ({{count}})', {
                  names: recipients.map((entry) => `@${entry.name}`).join(', '),
                  count: recipients.length
                })
              : t('voice.roomBroadcast', 'Room draft · no direct @mentions')}
          </span>
          <span aria-hidden="true">·</span>
          <span>{t('voice.reviewBeforeSend', 'Draft only · never auto-sends')}</span>
        </div>

        <div className="flex items-center gap-1.5">
          {!listening && hasDraft && (
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              disabled={submitting}
              onClick={onDiscard}
            >
              {t('common.discard', 'Discard')}
            </Button>
          )}
          <Button
            type="button"
            variant="messenger-primary"
            size="xs"
            disabled={!canSubmit}
            onClick={onSubmit}
          >
            {submitting && showSpinner ? (
              <LoadingSpinner className="size-3" />
            ) : (
              <CornerDownLeft aria-hidden="true" />
            )}
            <span>{t('voice.sendDraft', 'Send')}</span>
          </Button>
          {!listening && hasDraft && <ShortcutKeyCombo size="compact" keys={['↵']} />}
        </div>
      </div>
    </div>
  )
}
