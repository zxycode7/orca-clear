import { keybindingMatchesAction } from '../../../../shared/keybindings/matching'
import { shortcutPlatform } from '@/app-shell/chrome/app-window-chrome'
import { useAppStore } from '@/store'
import { useEffect, useRef, type KeyboardEvent } from 'react'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { registerMessengerSearch, focusMessengerSearch } from '@/lib/messenger-search-focus'
import { getWindowedCommandNavigation } from '@/lib/list-interaction/windowed-command-navigation'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { useTranslate } from '@/i18n/use-translate'

const rowSelector = 'button[data-messenger-result]'
function rowsFor(el: HTMLElement) {
  return Array.from(
    el.closest('[data-messenger-directory]')?.querySelectorAll<HTMLButtonElement>(rowSelector) ?? []
  )
}

export function navigateMessengerResults(event: KeyboardEvent<HTMLElement>): void {
  if (!(event.target instanceof HTMLElement)) {
    return
  }
  const active = event.target.closest<HTMLButtonElement>(rowSelector)
  if (!active) {
    return
  }
  const rows = rowsFor(active)
  const ids = rows.map((row) => row.dataset.messengerResult ?? '')
  const move = getWindowedCommandNavigation(event, ids, active.dataset.messengerResult)
  const target = move?.targetId && rows[ids.indexOf(move.targetId)]
  if (target) {
    event.preventDefault()
    target.focus()
  }
}

export function MessengerSearch({
  value,
  onChange,
  label,
  onReveal
}: {
  value: string
  onChange: (value: string) => void
  label: string
  onReveal?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const ref = useRef<HTMLInputElement>(null)
  const shortcut = useShortcutKeyDetails('worktree.palette')
  useEffect(
    () =>
      registerMessengerSearch(() => {
        onReveal?.()
        requestAnimationFrame(() => {
          ref.current?.focus()
          ref.current?.select()
        })
      }),
    [onReveal]
  )
  useEffect(() => {
    const shortcutPressed = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key === 'Process') {
        return
      }
      if (
        keybindingMatchesAction(
          'worktree.palette',
          event,
          shortcutPlatform,
          useAppStore.getState().keybindings
        ) &&
        focusMessengerSearch()
      ) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    document.addEventListener('keydown', shortcutPressed, true)
    return () => document.removeEventListener('keydown', shortcutPressed, true)
  }, [])
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeOwnedKeyboardEvent(event)) {
      return
    }
    if (event.key === 'Escape' && value) {
      event.preventDefault()
      event.stopPropagation()
      onChange('')
      return
    }
    if (event.key === 'ArrowDown' || (event.key === 'Enter' && value.trim())) {
      const first = rowsFor(event.currentTarget)[0]
      if (first) {
        event.preventDefault()
        if (event.key === 'Enter') {
          first.click()
        } else {
          first.focus()
        }
      }
    }
  }
  return (
    <div className="messenger-search flex h-9 items-center gap-2 rounded-lg px-3 focus-within:ring-2 focus-within:ring-callout-note/50">
      <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <Input
        ref={ref}
        surface="embedded"
        type="text"
        role="searchbox"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keyDown}
        aria-label={label}
        placeholder={label}
        className="min-w-0 flex-1"
      />
      {value ? (
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('messenger.clearSearch', 'Clear search')}
          onClick={() => {
            onChange('')
            ref.current?.focus()
          }}
        >
          <X />
        </Button>
      ) : (
        shortcut.keys.length > 0 && (
          <span className="messenger-search-keys" aria-hidden>
            <ShortcutKeyCombo {...shortcut} size="compact" />
          </span>
        )
      )}
    </div>
  )
}
