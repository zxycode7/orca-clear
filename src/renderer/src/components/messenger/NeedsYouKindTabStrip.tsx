import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { NEEDS_YOU_KINDS, type NeedsYouCountsByKind } from '../../../../shared/bots/needs-you-feed'
import {
  ALL_NEEDS_YOU_FILTER,
  NEEDS_YOU_KIND_SIGNAL,
  NEEDS_YOU_SIGNAL_DOT_CLASS,
  needsYouFilterTabLabel,
  type NeedsYouKindFilter
} from './needs-you-presentation'

const FILTER_TABS: readonly NeedsYouKindFilter[] = [ALL_NEEDS_YOU_FILTER, ...NEEDS_YOU_KINDS]

export type NeedsYouKindTabStripProps = {
  activeKind: NeedsYouKindFilter
  totalCount: number
  countsByKind: NeedsYouCountsByKind
  onSelectKind: (kind: NeedsYouKindFilter) => void
}

export function NeedsYouKindTabStrip({
  activeKind,
  totalCount,
  countsByKind,
  onSelectKind
}: NeedsYouKindTabStripProps): React.JSX.Element {
  const t = useTranslate()

  return (
    <div
      role="tablist"
      aria-label={t('needsYou.kindFilterLabel', 'Filter items by kind')}
      className="flex flex-wrap items-center gap-1 border-b border-border bg-muted/25 px-3 py-2"
    >
      {FILTER_TABS.map((tab) => {
        const count = tab === ALL_NEEDS_YOU_FILTER ? totalCount : countsByKind[tab]
        const active = activeKind === tab
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelectKind(tab)}
            className={cn(
              'inline-flex h-6 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-2xs font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
              active
                ? 'border-border bg-card text-foreground shadow-xs'
                : 'border-transparent text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            {tab !== ALL_NEEDS_YOU_FILTER && count > 0 && (
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  NEEDS_YOU_SIGNAL_DOT_CLASS[NEEDS_YOU_KIND_SIGNAL[tab]]
                )}
              />
            )}
            <span>{needsYouFilterTabLabel(t, tab)}</span>
            <span className="font-mono text-3xs tabular-nums text-muted-foreground">{count}</span>
          </button>
        )
      })}
    </div>
  )
}
