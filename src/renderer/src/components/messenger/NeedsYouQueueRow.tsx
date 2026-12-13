import { WifiOff } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NeedsYouItem } from '../../../../shared/bots/needs-you-feed'
import {
  NEEDS_YOU_KIND_SIGNAL,
  NEEDS_YOU_SIGNAL_DOT_CLASS,
  formatNeedsYouTimestamp,
  needsYouKindLabel
} from './needs-you-presentation'

export type NeedsYouQueueRowProps = {
  item: NeedsYouItem
  selected: boolean
  readOnly: boolean
  offlineBadge: string
  onSelect: (id: string) => void
  buttonRef?: (node: HTMLButtonElement | null) => void
}

export function NeedsYouQueueRow({
  item,
  selected,
  readOnly,
  offlineBadge,
  onSelect,
  buttonRef
}: NeedsYouQueueRowProps): React.JSX.Element {
  const t = useTranslate()
  const signal = NEEDS_YOU_KIND_SIGNAL[item.kind]
  const timeText = formatNeedsYouTimestamp(item.createdAt)

  return (
    <button
      ref={buttonRef}
      type="button"
      role="option"
      aria-selected={selected}
      data-current={selected ? 'true' : undefined}
      onClick={() => onSelect(item.id)}
      className={cn(
        'flex w-full cursor-pointer flex-col gap-1.5 px-3.5 py-2.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
        selected ? 'bg-accent' : 'bg-transparent hover:bg-accent/55',
        readOnly && 'opacity-80'
      )}
    >
      <div className="flex w-full items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={cn('size-1.5 shrink-0 rounded-full', NEEDS_YOU_SIGNAL_DOT_CLASS[signal])}
          />
          <span className="truncate text-xs font-medium text-foreground">{item.title}</span>
        </div>
        {timeText && (
          <span className="shrink-0 font-mono text-3xs tabular-nums text-muted-foreground">
            {timeText}
          </span>
        )}
      </div>

      <div className="flex w-full items-center justify-between gap-2 pl-3.5">
        <span className="min-w-0 flex-1 truncate font-mono text-3xs text-muted-foreground">
          {item.projectName} · {item.groupName}
        </span>
        <span className="shrink-0 text-3xs text-muted-foreground">
          {needsYouKindLabel(t, item.kind)}
        </span>
      </div>

      {readOnly && (
        <div className="pl-3.5">
          <span className="inline-flex items-center gap-1 rounded border border-border bg-muted/60 px-1.5 py-0.5 text-3xs text-muted-foreground">
            <WifiOff aria-hidden="true" className="size-2.5 shrink-0" />
            <span>{offlineBadge}</span>
          </span>
        </div>
      )}
    </button>
  )
}
