import { WifiOff } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { NeedsYouItem } from '../../../../shared/bots/needs-you-feed'
import {
  NEEDS_YOU_KIND_SIGNAL,
  NEEDS_YOU_SIGNAL_DOT_CLASS,
  OFFLINE_VIEW_ONLY_LABEL,
  formatNeedsYouTimestamp,
  needsYouKindLabel
} from './needs-you-presentation'
import { NeedsYouDetailActionBar, type NeedsYouDetailActions } from './NeedsYouDetailActionBar'
import { TechnicalMetaChip } from './TechnicalMetaChip'

export type { NeedsYouDetailActions }

export type NeedsYouDetailPaneProps = NeedsYouDetailActions & {
  item: NeedsYouItem
  hostLabel?: string
  readOnly: boolean
  offlineBadge?: string
  replyInputRef?: React.RefObject<HTMLTextAreaElement | null>
}

export function NeedsYouDetailPane({
  item,
  hostLabel,
  readOnly,
  offlineBadge,
  replyInputRef,
  onConfirmAgenda,
  onAnswerClarification,
  onOpenEvidence,
  onJumpToRoom
}: NeedsYouDetailPaneProps): React.JSX.Element {
  const t = useTranslate()
  const signal = NEEDS_YOU_KIND_SIGNAL[item.kind]
  const badgeText = offlineBadge ?? item.offlineBadge ?? OFFLINE_VIEW_ONLY_LABEL
  const timeText = formatNeedsYouTimestamp(item.createdAt)

  return (
    <article
      data-slot="needs-you-detail"
      data-item-kind={item.kind}
      data-read-only={readOnly ? 'true' : undefined}
      aria-label={item.title}
      className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5"
    >
      <header className="space-y-2.5 border-b border-border pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className={cn('size-2 shrink-0 rounded-full', NEEDS_YOU_SIGNAL_DOT_CLASS[signal])}
            />
            <span className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
              {needsYouKindLabel(t, item.kind)}
            </span>
            <TechnicalMetaChip
              kind="signature"
              icon={null}
              copyable={false}
              value={`P${item.priority}`}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {hostLabel && (
              <TechnicalMetaChip
                kind="signature"
                icon={readOnly ? <WifiOff aria-hidden="true" className="size-3 shrink-0" /> : null}
                copyable={false}
                value={hostLabel}
              />
            )}
            {timeText && (
              <TechnicalMetaChip kind="duration" icon={null} copyable={false} value={timeText} />
            )}
          </div>
        </div>
        <div className="space-y-1">
          <p className="flex flex-wrap items-center gap-1.5 font-mono text-2xs text-muted-foreground">
            <span className="truncate font-medium text-foreground/85">{item.projectName}</span>
            <span aria-hidden="true">/</span>
            <span className="truncate">{item.groupName}</span>
            {item.actorName && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate">{item.actorName}</span>
              </>
            )}
          </p>
          <h2 className="text-base font-semibold tracking-[-0.02em] text-foreground">
            {item.title}
          </h2>
        </div>
      </header>

      {readOnly && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground"
        >
          <WifiOff aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="font-medium text-foreground/85">{badgeText}</span>
          <span>{t('needsYou.offlineExplain', 'Actions resume when the host reconnects.')}</span>
        </div>
      )}

      <section
        aria-label={t('needsYou.contextHeading', 'Context')}
        className="rounded-xl border border-border bg-card p-4 shadow-xs"
      >
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          {t('needsYou.contextHeading', 'Context')}
        </p>
        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
          {item.summary || t('needsYou.noSummary', 'No additional details attached.')}
        </p>
      </section>

      <NeedsYouDetailActionBar
        item={item}
        readOnly={readOnly}
        replyInputRef={replyInputRef}
        onConfirmAgenda={onConfirmAgenda}
        onAnswerClarification={onAnswerClarification}
        onOpenEvidence={onOpenEvidence}
        onJumpToRoom={onJumpToRoom}
      />
    </article>
  )
}
