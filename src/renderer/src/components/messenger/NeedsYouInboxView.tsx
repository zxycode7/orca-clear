import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, WifiOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  countNeedsYouItemsByKind,
  sortNeedsYouItems,
  type NeedsYouHostStatus,
  type NeedsYouItem
} from '../../../../shared/bots/needs-you-feed'
import {
  ALL_NEEDS_YOU_FILTER,
  OFFLINE_VIEW_ONLY_LABEL,
  type NeedsYouKindFilter
} from './needs-you-presentation'
import { NeedsYouDetailPane, type NeedsYouDetailActions } from './NeedsYouDetailPane'
import { NeedsYouKindTabStrip } from './NeedsYouKindTabStrip'
import { NeedsYouQueueRow } from './NeedsYouQueueRow'
import { useNeedsYouKeyboardNav } from './use-needs-you-keyboard-nav'

const EMPTY_HOSTS: readonly NeedsYouHostStatus[] = []

export type NeedsYouInboxViewProps = NeedsYouDetailActions & {
  items: readonly NeedsYouItem[]
  hosts?: readonly NeedsYouHostStatus[]
  initialSelectedId?: string
  enableKeyboardShortcuts?: boolean
  className?: string
}

export function NeedsYouInboxView({
  items,
  hosts = EMPTY_HOSTS,
  initialSelectedId,
  enableKeyboardShortcuts = true,
  onConfirmAgenda,
  onAnswerClarification,
  onOpenEvidence,
  onJumpToRoom,
  className
}: NeedsYouInboxViewProps): React.JSX.Element {
  const t = useTranslate()
  const [kindFilter, setKindFilter] = useState<NeedsYouKindFilter>(ALL_NEEDS_YOU_FILTER)
  const [projectFilter, setProjectFilter] = useState<string>(ALL_NEEDS_YOU_FILTER)
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId ?? null)
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null)

  const sortedItems = useMemo(() => sortNeedsYouItems(items), [items])
  const hostById = useMemo(() => new Map(hosts.map((host) => [host.hostId, host])), [hosts])
  const hasOfflineHost = useMemo(() => hosts.some((host) => host.state === 'offline'), [hosts])
  const projectOptions = useMemo(
    () => [...new Map(sortedItems.map((item) => [item.projectId, item.projectName])).entries()],
    [sortedItems]
  )
  const activeProject =
    projectFilter === ALL_NEEDS_YOU_FILTER || projectOptions.some(([id]) => id === projectFilter)
      ? projectFilter
      : ALL_NEEDS_YOU_FILTER

  const projectScopedItems = useMemo(
    () =>
      activeProject === ALL_NEEDS_YOU_FILTER
        ? sortedItems
        : sortedItems.filter((item) => item.projectId === activeProject),
    [sortedItems, activeProject]
  )
  const countsByKind = useMemo(
    () => countNeedsYouItemsByKind(projectScopedItems),
    [projectScopedItems]
  )
  const visibleItems = useMemo(
    () =>
      kindFilter === ALL_NEEDS_YOU_FILTER
        ? projectScopedItems
        : projectScopedItems.filter((item) => item.kind === kindFilter),
    [projectScopedItems, kindFilter]
  )
  const selectedItem =
    visibleItems.length === 0
      ? null
      : (visibleItems.find((item) => item.id === selectedId) ?? visibleItems[0])

  const isReadOnly = (item: NeedsYouItem): boolean =>
    item.readOnly === true || hostById.get(item.hostId)?.state === 'offline'
  const offlineBadgeFor = (item: NeedsYouItem): string => {
    const host = hostById.get(item.hostId)
    return host?.state === 'offline' ? host.badge : (item.offlineBadge ?? OFFLINE_VIEW_ONLY_LABEL)
  }

  useNeedsYouKeyboardNav({
    enabled: enableKeyboardShortcuts,
    items: visibleItems,
    selectedItem,
    hostById,
    rowRefs,
    replyInputRef,
    onSelectId: setSelectedId,
    onConfirmAgenda,
    onOpenEvidence,
    onJumpToRoom
  })

  return (
    <section
      data-slot="needs-you-inbox"
      aria-label={t('needsYou.inboxTitle', 'Needs You')}
      className={cn(
        '@container/needs-you flex min-h-0 flex-1 flex-col bg-background text-foreground',
        className
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="text-sm font-semibold tracking-[-0.02em] text-foreground">
            {t('needsYou.inboxTitle', 'Needs You')}
          </h1>
          <span className="inline-flex h-5 items-center rounded-full border border-border bg-muted/60 px-2 font-mono text-2xs font-medium tabular-nums text-foreground">
            {sortedItems.length}
          </span>
          {hasOfflineHost && (
            <span className="inline-flex h-5 items-center gap-1 rounded-full border border-border bg-muted/45 px-2 text-2xs text-muted-foreground">
              <WifiOff aria-hidden="true" className="size-3 shrink-0" />
              <span>{t('needsYou.offlineBadge', 'Host offline · view only')}</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {projectOptions.length > 1 && (
            <Select value={activeProject} onValueChange={setProjectFilter}>
              <SelectTrigger
                size="xs"
                aria-label={t('needsYou.projectFilter', 'Filter by project')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL_NEEDS_YOU_FILTER}>
                  {t('needsYou.allProjects', 'All projects')}
                </SelectItem>
                {projectOptions.map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {sortedItems.length > 0 && (
            <div className="hidden items-center gap-1.5 text-2xs text-muted-foreground @2xl/needs-you:inline-flex">
              <ShortcutKeyCombo size="compact" keys={['J']} />
              <ShortcutKeyCombo size="compact" keys={['K']} />
              <span>{t('needsYou.keyHintNavigate', 'Navigate')}</span>
              <ShortcutKeyCombo size="compact" keys={['↵']} />
              <span>{t('needsYou.keyHintAct', 'Act')}</span>
            </div>
          )}
        </div>
      </header>

      {sortedItems.length === 0 ? (
        <div
          data-slot="needs-you-empty"
          className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center"
        >
          <CheckCircle2 aria-hidden="true" className="size-5 text-muted-foreground" />
          <p className="text-sm font-medium tracking-[-0.015em] text-foreground">
            {t('needsYou.emptyTitle', 'All clear · No items need your decision')}
          </p>
          <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
            {t(
              'needsYou.emptyBody',
              'Clarifications, agenda drafts, escalations, and evidence bundles across connected projects will surface here.'
            )}
          </p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col @2xl/needs-you:grid @2xl/needs-you:grid-cols-[minmax(300px,360px)_minmax(0,1fr)]">
          <div className="flex max-h-56 min-h-0 shrink-0 flex-col border-b border-border @2xl/needs-you:max-h-none @2xl/needs-you:border-r @2xl/needs-you:border-b-0">
            <NeedsYouKindTabStrip
              activeKind={kindFilter}
              totalCount={projectScopedItems.length}
              countsByKind={countsByKind}
              onSelectKind={setKindFilter}
            />

            {visibleItems.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-2.5 px-4 py-8 text-center">
                <p className="text-xs text-muted-foreground">
                  {t('needsYou.noFilterMatches', 'No items match the current filter.')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => {
                    setKindFilter(ALL_NEEDS_YOU_FILTER)
                    setProjectFilter(ALL_NEEDS_YOU_FILTER)
                  }}
                >
                  {t('needsYou.resetFilters', 'Reset filters')}
                </Button>
              </div>
            ) : (
              <div
                role="listbox"
                aria-label={t('needsYou.queueLabel', 'Pending decisions')}
                className="scrollbar-sleek min-h-0 flex-1 divide-y divide-border overflow-auto"
              >
                {visibleItems.map((item) => (
                  <NeedsYouQueueRow
                    key={item.id}
                    item={item}
                    selected={selectedItem?.id === item.id}
                    readOnly={isReadOnly(item)}
                    offlineBadge={offlineBadgeFor(item)}
                    onSelect={setSelectedId}
                    buttonRef={(node) => {
                      if (node) {
                        rowRefs.current.set(item.id, node)
                      } else {
                        rowRefs.current.delete(item.id)
                      }
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="flex min-h-0 flex-1 flex-col bg-background">
            {selectedItem ? (
              <NeedsYouDetailPane
                key={selectedItem.id}
                item={selectedItem}
                hostLabel={hostById.get(selectedItem.hostId)?.hostLabel ?? selectedItem.hostId}
                readOnly={isReadOnly(selectedItem)}
                offlineBadge={isReadOnly(selectedItem) ? offlineBadgeFor(selectedItem) : undefined}
                replyInputRef={replyInputRef}
                onConfirmAgenda={onConfirmAgenda}
                onAnswerClarification={onAnswerClarification}
                onOpenEvidence={onOpenEvidence}
                onJumpToRoom={onJumpToRoom}
              />
            ) : (
              <div className="flex flex-1 items-center justify-center p-6 text-xs text-muted-foreground">
                {t('needsYou.selectItemHint', 'Select an item to review context and act.')}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
