import { Columns2, MessageSquare, Network } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { RoomSurfaceMode } from './conversation-inspector-context'

export function RoomSurfaceModeSwitcher({
  mode,
  onChange,
  hasWarRoom = true,
  className
}: {
  mode: RoomSurfaceMode
  onChange: (mode: RoomSurfaceMode) => void
  hasWarRoom?: boolean
  className?: string
}): React.JSX.Element {
  const t = useTranslate()

  const items: readonly {
    id: RoomSurfaceMode
    label: string
    icon: typeof MessageSquare
    disabled?: boolean
  }[] = [
    { id: 'focus', label: t('room.mode.focus', 'Focus'), icon: MessageSquare },
    { id: 'canvas', label: t('room.mode.canvas', 'Canvas'), icon: Columns2 },
    {
      id: 'war-room',
      label: t('room.mode.warRoom', 'War Room'),
      icon: Network,
      disabled: !hasWarRoom
    }
  ]

  return (
    <div
      data-slot="room-surface-mode-switcher"
      role="group"
      aria-label={t('room.mode.label', 'Workspace surface mode')}
      className={cn(
        'inline-flex shrink-0 items-center rounded-md border border-border bg-muted/70 p-0.5',
        className
      )}
    >
      {items.map(({ id, label, icon: Icon, disabled }) => {
        const active = mode === id
        return (
          <button
            key={id}
            type="button"
            disabled={disabled}
            aria-pressed={active}
            data-surface-mode={id}
            onClick={() => onChange(id)}
            onKeyDown={(event) => {
              const buttons = Array.from(
                event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
                  'button:not(:disabled)'
                ) ?? []
              )
              const index = buttons.indexOf(event.currentTarget)
              const next =
                event.key === 'Home'
                  ? buttons[0]
                  : event.key === 'End'
                    ? buttons.at(-1)
                    : event.key === 'ArrowRight'
                      ? buttons[(index + 1) % buttons.length]
                      : event.key === 'ArrowLeft'
                        ? buttons[(index + buttons.length - 1) % buttons.length]
                        : undefined
              if (next) {
                event.preventDefault()
                next.focus()
              }
            }}
            className={cn(
              'inline-flex h-6 cursor-pointer items-center gap-1 rounded-sm px-2 text-2xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45 motion-safe:transition-colors',
              active
                ? 'bg-card text-foreground shadow-xs ring-1 ring-inset ring-border'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            <Icon aria-hidden="true" className="size-3 shrink-0" />
            <span>{label}</span>
          </button>
        )
      })}
    </div>
  )
}
