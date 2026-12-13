import { useEffect } from 'react'
import { motionSafeScrollBehavior } from '@/hooks/theme/usePrefersReducedMotion'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { NeedsYouHostStatus, NeedsYouItem } from '../../../../shared/bots/needs-you-feed'
import { isEditableKeyboardTarget } from './needs-you-presentation'

export type UseNeedsYouKeyboardNavOptions = {
  enabled: boolean
  items: readonly NeedsYouItem[]
  selectedItem: NeedsYouItem | null
  hostById: ReadonlyMap<string, NeedsYouHostStatus>
  rowRefs: React.RefObject<Map<string, HTMLButtonElement>>
  replyInputRef: React.RefObject<HTMLTextAreaElement | null>
  onSelectId: (id: string) => void
  onConfirmAgenda?: (item: NeedsYouItem) => void | Promise<void>
  onOpenEvidence?: (item: NeedsYouItem) => void | Promise<void>
  onJumpToRoom?: (item: NeedsYouItem) => void
}

export function useNeedsYouKeyboardNav({
  enabled,
  items,
  selectedItem,
  hostById,
  rowRefs,
  replyInputRef,
  onSelectId,
  onConfirmAgenda,
  onOpenEvidence,
  onJumpToRoom
}: UseNeedsYouKeyboardNavOptions): void {
  useEffect(() => {
    if (!enabled || items.length === 0) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        isImeOwnedKeyboardEvent(event) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isEditableKeyboardTarget(event.target)
      ) {
        return
      }
      const index = selectedItem ? items.findIndex((entry) => entry.id === selectedItem.id) : 0
      if (event.key === 'j' || event.key === 'ArrowDown') {
        event.preventDefault()
        const next = items[Math.min(items.length - 1, index + 1)]
        if (next) {
          onSelectId(next.id)
          rowRefs.current
            .get(next.id)
            ?.scrollIntoView({ behavior: motionSafeScrollBehavior(), block: 'nearest' })
        }
        return
      }
      if (event.key === 'k' || event.key === 'ArrowUp') {
        event.preventDefault()
        const prev = items[Math.max(0, index - 1)]
        if (prev) {
          onSelectId(prev.id)
          rowRefs.current
            .get(prev.id)
            ?.scrollIntoView({ behavior: motionSafeScrollBehavior(), block: 'nearest' })
        }
        return
      }
      if (event.key === 'Enter' && selectedItem && !(event.target instanceof HTMLButtonElement)) {
        event.preventDefault()
        const readOnly =
          selectedItem.readOnly === true || hostById.get(selectedItem.hostId)?.state === 'offline'
        if (selectedItem.kind === 'clarification-or-approval') {
          replyInputRef.current?.focus()
        } else if (selectedItem.kind === 'agenda-draft' && !readOnly) {
          void onConfirmAgenda?.(selectedItem)
        } else if (selectedItem.kind === 'evidence-ready') {
          void onOpenEvidence?.(selectedItem)
        } else {
          onJumpToRoom?.(selectedItem)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    enabled,
    items,
    selectedItem,
    hostById,
    rowRefs,
    replyInputRef,
    onSelectId,
    onConfirmAgenda,
    onOpenEvidence,
    onJumpToRoom
  ])
}
