import type { useTranslate } from '@/i18n/use-translate'
import type { NeedsYouKind } from '../../../../shared/bots/needs-you-feed'
import type { TechnicalMetaSignal } from './TechnicalMetaChip'

export const ALL_NEEDS_YOU_FILTER = 'all'
export const OFFLINE_VIEW_ONLY_LABEL = 'Host offline · view only'

export type NeedsYouKindFilter = typeof ALL_NEEDS_YOU_FILTER | NeedsYouKind

export const NEEDS_YOU_KIND_SIGNAL: Record<
  NeedsYouKind,
  Exclude<TechnicalMetaSignal, 'neutral'>
> = {
  'clarification-or-approval': 'attention',
  'agenda-draft': 'attention',
  'decision-required': 'block',
  'evidence-ready': 'pass'
}

export const NEEDS_YOU_SIGNAL_DOT_CLASS: Record<Exclude<TechnicalMetaSignal, 'neutral'>, string> = {
  pass: 'bg-signal-pass',
  attention: 'bg-signal-attention',
  block: 'bg-signal-block'
}

export function needsYouKindLabel(t: ReturnType<typeof useTranslate>, kind: NeedsYouKind): string {
  switch (kind) {
    case 'clarification-or-approval':
      return t('needsYou.kind.clarification', 'Clarification & Approval')
    case 'agenda-draft':
      return t('needsYou.kind.agendaDraft', 'Agenda Draft')
    case 'decision-required':
      return t('needsYou.kind.decision', 'Decision')
    case 'evidence-ready':
      return t('needsYou.kind.evidenceReady', 'Evidence Ready')
  }
}

export function needsYouFilterTabLabel(
  t: ReturnType<typeof useTranslate>,
  filter: NeedsYouKindFilter
): string {
  if (filter === ALL_NEEDS_YOU_FILTER) {
    return t('needsYou.filter.all', 'All')
  }
  return needsYouKindLabel(t, filter)
}

export function formatNeedsYouTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
    return ''
  }
  const date = new Date(timestampMs)
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${hours}:${minutes}`
}

export function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  if (target.isContentEditable) {
    return true
  }
  const tag = target.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true
  }
  return Boolean(target.closest('[contenteditable="true"], [role="textbox"], [role="combobox"]'))
}
