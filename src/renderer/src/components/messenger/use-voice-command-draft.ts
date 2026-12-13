import { useEffect, useMemo, useRef, useState } from 'react'
import {
  buildLocalVoiceHotwordsPrompt,
  resolveVoiceMentionDraft,
  uniqueVoiceMentionBotIds,
  type VoiceHotwordMember,
  type VoiceMentionDraft
} from '../../../../shared/bots/voice-hotwords'
import type { ResolvedVoiceRecipient } from './VoiceMentionDraftTray'

const DEFER_SPINNER_MS = 200

function stripMemberAtPrefix(draft: VoiceMentionDraft, botId: string): string {
  const spans = draft.mentions
    .filter((span) => span.botId === botId)
    .toSorted((left, right) => right.start - left.start)
  let nextText = draft.text
  for (const span of spans) {
    if (nextText[span.start] === '@') {
      nextText = `${nextText.slice(0, span.start)}${nextText.slice(span.start + 1)}`
    }
  }
  return nextText
}

export type UseVoiceCommandDraftOptions = {
  members: readonly VoiceHotwordMember[]
  projectFileHints?: readonly string[]
  activeBranch?: string | null
  listening?: boolean
  elapsedSeconds?: number
  partialTranscript: string
  initialTranscript: string
  disabled: boolean
  onStartListening?: (payload: {
    hotwordsPrompt: string
    members: readonly VoiceHotwordMember[]
  }) => void | Promise<void>
  onStopListening?: () => void | Promise<void>
  onDraftChange?: (draft: VoiceMentionDraft, recipientBotIds: readonly string[]) => void
  onSubmitDraft?: (
    draft: VoiceMentionDraft,
    recipientBotIds: readonly string[]
  ) => void | Promise<void>
}

export function useVoiceCommandDraft({
  members,
  projectFileHints,
  activeBranch,
  listening: controlledListening,
  elapsedSeconds: controlledElapsedSeconds,
  partialTranscript,
  initialTranscript,
  disabled,
  onStartListening,
  onStopListening,
  onDraftChange,
  onSubmitDraft
}: UseVoiceCommandDraftOptions) {
  const [localListening, setLocalListening] = useState(false)
  const [localElapsed, setLocalElapsed] = useState(0)
  const [draftText, setDraftText] = useState(initialTranscript)
  const [suppressedBotIds, setSuppressedBotIds] = useState<ReadonlySet<string>>(() => new Set())
  const [submitting, setSubmitting] = useState(false)
  const [showSpinner, setShowSpinner] = useState(false)
  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isListening = controlledListening ?? localListening
  const elapsedSeconds = controlledElapsedSeconds ?? localElapsed

  useEffect(
    () => () => {
      if (spinnerTimerRef.current !== null) {
        clearTimeout(spinnerTimerRef.current)
      }
    },
    []
  )

  useEffect(() => {
    if (!isListening || controlledElapsedSeconds !== undefined) {
      return
    }
    const startedAt = Date.now()
    const timer = setInterval(() => {
      setLocalElapsed(Math.floor((Date.now() - startedAt) / 1000))
    }, 250)
    return () => clearInterval(timer)
  }, [isListening, controlledElapsedSeconds])

  const hotwordsPrompt = useMemo(
    () => buildLocalVoiceHotwordsPrompt({ members, projectFileHints, activeBranch }),
    [members, projectFileHints, activeBranch]
  )
  const activeMembers = useMemo(
    () => members.filter((member) => !suppressedBotIds.has(member.botId)),
    [members, suppressedBotIds]
  )
  const sourceText = isListening
    ? [draftText.trim(), partialTranscript.trim()].filter(Boolean).join(' ')
    : draftText
  const resolvedDraft = useMemo(
    () => resolveVoiceMentionDraft(sourceText, activeMembers),
    [sourceText, activeMembers]
  )
  const recipientBotIds = useMemo(() => uniqueVoiceMentionBotIds(resolvedDraft), [resolvedDraft])
  const recipients = useMemo<ResolvedVoiceRecipient[]>(() => {
    const byId = new Map<string, string>()
    for (const mention of resolvedDraft.mentions) {
      if (!byId.has(mention.botId)) {
        byId.set(mention.botId, mention.name)
      }
    }
    return [...byId.entries()].map(([botId, name]) => ({ botId, name }))
  }, [resolvedDraft.mentions])

  const startCapture = (): void => {
    if (disabled || submitting || isListening) {
      return
    }
    if (controlledListening === undefined) {
      setLocalElapsed(0)
      setLocalListening(true)
    }
    void onStartListening?.({ hotwordsPrompt, members })
  }

  const stopCapture = (): void => {
    if (!isListening) {
      return
    }
    if (partialTranscript.trim()) {
      const merged = [draftText.trim(), partialTranscript.trim()].filter(Boolean).join(' ')
      setDraftText(merged)
      const nextDraft = resolveVoiceMentionDraft(merged, activeMembers)
      onDraftChange?.(nextDraft, uniqueVoiceMentionBotIds(nextDraft))
    }
    if (controlledListening === undefined) {
      setLocalListening(false)
    }
    void onStopListening?.()
  }

  const handleTextChange = (nextText: string): void => {
    setDraftText(nextText)
    const nextSuppressed = nextText.trim() ? suppressedBotIds : new Set<string>()
    if (!nextText.trim() && suppressedBotIds.size > 0) {
      setSuppressedBotIds(nextSuppressed)
    }
    const nextMembers = members.filter((member) => !nextSuppressed.has(member.botId))
    const nextDraft = resolveVoiceMentionDraft(nextText, nextMembers)
    onDraftChange?.(nextDraft, uniqueVoiceMentionBotIds(nextDraft))
  }

  const handleRemoveRecipient = (botId: string): void => {
    const nextSuppressed = new Set(suppressedBotIds)
    nextSuppressed.add(botId)
    const nextText = stripMemberAtPrefix(resolvedDraft, botId)
    setSuppressedBotIds(nextSuppressed)
    setDraftText(nextText)
    const nextMembers = members.filter((member) => !nextSuppressed.has(member.botId))
    const nextDraft = resolveVoiceMentionDraft(nextText, nextMembers)
    onDraftChange?.(nextDraft, uniqueVoiceMentionBotIds(nextDraft))
  }

  const handleDiscard = (): void => {
    setDraftText('')
    setSuppressedBotIds(new Set())
    onDraftChange?.(resolveVoiceMentionDraft('', members), [])
  }

  const canSubmit =
    Boolean(onSubmitDraft) &&
    !isListening &&
    !disabled &&
    !submitting &&
    resolvedDraft.text.trim().length > 0

  const handleSubmit = async (): Promise<void> => {
    if (!canSubmit || !onSubmitDraft) {
      return
    }
    setSubmitting(true)
    spinnerTimerRef.current = setTimeout(() => setShowSpinner(true), DEFER_SPINNER_MS)
    try {
      await onSubmitDraft(resolvedDraft, recipientBotIds)
      setDraftText('')
      setSuppressedBotIds(new Set())
    } finally {
      if (spinnerTimerRef.current !== null) {
        clearTimeout(spinnerTimerRef.current)
        spinnerTimerRef.current = null
      }
      setShowSpinner(false)
      setSubmitting(false)
    }
  }

  return {
    isListening,
    elapsedSeconds,
    hotwordsPrompt,
    resolvedDraft,
    recipients,
    submitting,
    showSpinner,
    canSubmit,
    startCapture,
    stopCapture,
    handleTextChange,
    handleRemoveRecipient,
    handleDiscard,
    handleSubmit
  }
}
