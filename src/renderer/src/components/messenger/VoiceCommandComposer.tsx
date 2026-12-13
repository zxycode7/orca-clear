import { useRef } from 'react'
import { Cpu, Mic, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { VoiceHotwordMember, VoiceMentionDraft } from '../../../../shared/bots/voice-hotwords'
import { TechnicalMetaChip } from './TechnicalMetaChip'
import { useVoiceCommandDraft } from './use-voice-command-draft'
import { VoiceMentionDraftTray } from './VoiceMentionDraftTray'
import { VoiceVadMeter } from './VoiceVadMeter'

export type VoiceCommandStartPayload = {
  hotwordsPrompt: string
  members: readonly VoiceHotwordMember[]
}

export type VoiceCommandComposerProps = {
  members: readonly VoiceHotwordMember[]
  projectFileHints?: readonly string[]
  activeBranch?: string | null
  offlineReady?: boolean
  listening?: boolean
  vadActive?: boolean
  vadLevels?: readonly number[]
  elapsedSeconds?: number
  partialTranscript?: string
  initialTranscript?: string
  error?: string | null
  disabled?: boolean
  onStartListening?: (payload: VoiceCommandStartPayload) => void | Promise<void>
  onStopListening?: () => void | Promise<void>
  onDraftChange?: (draft: VoiceMentionDraft, recipientBotIds: readonly string[]) => void
  onSubmitDraft?: (
    draft: VoiceMentionDraft,
    recipientBotIds: readonly string[]
  ) => void | Promise<void>
  className?: string
}

export function VoiceCommandComposer({
  members,
  projectFileHints,
  activeBranch,
  offlineReady = true,
  listening,
  vadActive = false,
  vadLevels,
  elapsedSeconds,
  partialTranscript = '',
  initialTranscript = '',
  error = null,
  disabled = false,
  onStartListening,
  onStopListening,
  onDraftChange,
  onSubmitDraft,
  className
}: VoiceCommandComposerProps): React.JSX.Element {
  const t = useTranslate()
  const holdActiveRef = useRef(false)
  const state = useVoiceCommandDraft({
    members,
    projectFileHints,
    activeBranch,
    listening,
    elapsedSeconds,
    partialTranscript,
    initialTranscript,
    disabled,
    onStartListening,
    onStopListening,
    onDraftChange,
    onSubmitDraft
  })

  const hasDraft = state.resolvedDraft.text.trim().length > 0
  const hotwordsDetail = state.hotwordsPrompt
    ? t('voice.hotwordsDetail', 'On-device STT · Hotwords: {{prompt}}', {
        prompt: state.hotwordsPrompt
      })
    : t('voice.localOfflineDetail', 'On-device local speech recognition · no cloud upload')

  return (
    <section
      data-slot="voice-command-composer"
      data-voice-state={state.isListening ? 'listening' : hasDraft ? 'review' : 'idle'}
      data-auto-send={String(state.resolvedDraft.autoSend)}
      data-hotwords-prompt={state.hotwordsPrompt}
      aria-label={t('voice.composerLabel', 'Local voice command composer')}
      className={cn(
        'rounded-xl border border-border bg-card text-card-foreground shadow-xs',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <Button
            type="button"
            variant={state.isListening ? 'messenger-primary' : 'outline'}
            size="xs"
            className="w-28"
            disabled={disabled || state.submitting}
            aria-pressed={state.isListening}
            onPointerDown={(event) => {
              if (event.button !== 0 || state.isListening) {
                return
              }
              holdActiveRef.current = true
              state.startCapture()
            }}
            onPointerUp={() => {
              if (holdActiveRef.current) {
                holdActiveRef.current = false
                state.stopCapture()
              }
            }}
            onPointerCancel={() => {
              if (holdActiveRef.current) {
                holdActiveRef.current = false
                state.stopCapture()
              }
            }}
            onClick={() => {
              if (holdActiveRef.current) {
                return
              }
              if (state.isListening) {
                state.stopCapture()
              } else {
                state.startCapture()
              }
            }}
          >
            {state.isListening ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
            <span>
              {state.isListening
                ? t('voice.stopCapture', 'Listening')
                : t('voice.pushToTalk', 'Push to talk')}
            </span>
          </Button>
          <VoiceVadMeter
            listening={state.isListening}
            vadActive={vadActive}
            vadLevels={vadLevels}
            elapsedSeconds={state.elapsedSeconds}
          />
        </div>
        <TechnicalMetaChip
          kind="signature"
          copyable={false}
          signal={offlineReady ? 'pass' : 'attention'}
          icon={<Cpu aria-hidden="true" className="size-3 shrink-0" />}
          value={t('voice.localOffline', 'Local offline')}
          detail={hotwordsDetail}
        />
      </div>

      {error && (
        <p
          role="alert"
          className="flex items-center gap-2 border-t border-border bg-muted/40 px-3 py-1.5 text-2xs text-foreground"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-signal-block" />
          <span className="truncate">{error}</span>
        </p>
      )}

      {(state.isListening || hasDraft) && (
        <VoiceMentionDraftTray
          draft={state.resolvedDraft}
          recipients={state.recipients}
          listening={state.isListening}
          disabled={disabled}
          submitting={state.submitting}
          showSpinner={state.showSpinner}
          canSubmit={state.canSubmit}
          onTextChange={state.handleTextChange}
          onRemoveRecipient={state.handleRemoveRecipient}
          onDiscard={state.handleDiscard}
          onSubmit={() => void state.handleSubmit()}
        />
      )}
    </section>
  )
}
