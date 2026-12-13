import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  FileDiff,
  FileText,
  Globe,
  Send,
  Trash2,
  X
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  clearRoomAnnotations,
  removeAnnotation,
  useRoomAnnotations
} from '@/lib/room-annotation-tray'
import {
  formatAnnotationAnchorLabel,
  formatAnnotationBatchMessage,
  type ArtifactAnnotationAnchor,
  type ArtifactAnnotationDraft
} from '../../../../shared/bots/artifact-annotation'

const ALL_MEMBERS_VALUE = '__all__'
const EMPTY_MEMBERS: readonly AnnotationTargetMember[] = []

export type AnnotationTargetMember = {
  id: string
  name: string
}

export type AnnotationBatchSendPayload = {
  message: string
  drafts: readonly ArtifactAnnotationDraft[]
  targetMemberId?: string
  targetMention?: string
}

function AnchorKindIcon({ kind }: { kind: ArtifactAnnotationAnchor['kind'] }): React.JSX.Element {
  switch (kind) {
    case 'diff-line':
      return <FileDiff aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    case 'browser-element':
      return <Globe aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    case 'document-range':
      return <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
    case 'visual-point':
      return <Crosshair aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
  }
}

export type AnnotationTrayProps = {
  hostId: string
  groupId: string
  drafts?: readonly ArtifactAnnotationDraft[]
  members?: readonly AnnotationTargetMember[]
  initialTargetMemberId?: string
  variant?: 'docked' | 'floating'
  defaultExpanded?: boolean
  onRemove?: (annotationId: string) => void
  onClear?: () => void
  onJumpToAnchor?: (anchor: ArtifactAnnotationAnchor) => void
  onSendBatch?: (payload: AnnotationBatchSendPayload) => void | Promise<void>
  className?: string
}

export function AnnotationTray({
  hostId,
  groupId,
  drafts: controlledDrafts,
  members = EMPTY_MEMBERS,
  initialTargetMemberId,
  variant = 'docked',
  defaultExpanded = true,
  onRemove,
  onClear,
  onJumpToAnchor,
  onSendBatch,
  className
}: AnnotationTrayProps): React.JSX.Element | null {
  const t = useTranslate()
  const storeDrafts = useRoomAnnotations(hostId, groupId)
  const drafts = controlledDrafts ?? storeDrafts
  const [expanded, setExpanded] = useState(defaultExpanded)
  const [targetId, setTargetId] = useState(initialTargetMemberId ?? ALL_MEMBERS_VALUE)
  const [sending, setSending] = useState(false)

  if (drafts.length === 0) {
    return null
  }

  const chosenMember =
    targetId !== ALL_MEMBERS_VALUE ? members.find((member) => member.id === targetId) : undefined

  const handleRemove = (id: string) => {
    if (onRemove) {
      onRemove(id)
      return
    }
    removeAnnotation(hostId, groupId, id)
  }

  const handleClear = () => {
    if (onClear) {
      onClear()
      return
    }
    clearRoomAnnotations(hostId, groupId)
  }

  const handleSend = async () => {
    if (sending || drafts.length === 0) {
      return
    }
    const message = formatAnnotationBatchMessage(drafts, {
      targetMention: chosenMember?.name
    })
    if (!message) {
      return
    }
    setSending(true)
    try {
      await onSendBatch?.({
        message,
        drafts,
        targetMemberId: chosenMember?.id,
        targetMention: chosenMember?.name
      })
      if (!controlledDrafts) {
        clearRoomAnnotations(hostId, groupId)
      }
    } finally {
      setSending(false)
    }
  }

  const sendLabel =
    drafts.length === 1
      ? t('annotations.sendOne', 'Send 1 note to chat')
      : t('annotations.sendMany', 'Send {{count}} notes to chat', { count: drafts.length })

  return (
    <section
      data-slot="annotation-tray"
      data-variant={variant}
      aria-label={t('annotations.trayLabel', 'Queued review annotations')}
      className={cn(
        'flex shrink-0 flex-col text-foreground',
        variant === 'floating'
          ? 'rounded-xl border border-border bg-popover text-popover-foreground shadow-floating'
          : 'border-t border-border bg-card text-card-foreground',
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="inline-flex min-w-0 cursor-pointer items-center gap-1.5 rounded-sm text-left text-xs font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {expanded ? (
            <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span className="truncate">{t('annotations.title', 'Review notes')}</span>
          <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-2xs font-medium tabular-nums text-muted-foreground">
            {drafts.length}
          </span>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          {members.length > 0 && (
            <Select value={targetId} onValueChange={setTargetId}>
              <SelectTrigger
                size="xs"
                aria-label={t('annotations.targetMember', 'Assign notes to member')}
                className="w-32"
              >
                <SelectValue placeholder={t('annotations.allMembers', 'Everyone')} />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value={ALL_MEMBERS_VALUE}>
                  {t('annotations.allMembers', 'Everyone')}
                </SelectItem>
                {members.map((member) => (
                  <SelectItem key={member.id} value={member.id}>
                    @{member.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}

          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            disabled={sending}
            aria-label={t('annotations.clearAll', 'Clear queued notes')}
            onClick={handleClear}
          >
            <Trash2 aria-hidden="true" />
          </Button>

          <Button
            type="button"
            variant="messenger-primary"
            size="send-notes"
            disabled={sending}
            onClick={() => void handleSend()}
          >
            <Send aria-hidden="true" />
            <span className="tabular-nums">{sendLabel}</span>
          </Button>
        </div>
      </div>

      {expanded && (
        <ul className="scrollbar-sleek max-h-72 divide-y divide-border overflow-auto border-t border-border">
          {drafts.map((draft) => {
            const anchorLabel = formatAnnotationAnchorLabel(draft.anchor)
            return (
              <li
                key={draft.id}
                data-annotation-kind={draft.anchor.kind}
                className="flex items-start gap-2.5 px-3 py-2 text-xs"
              >
                <span className="mt-0.5">
                  <AnchorKindIcon kind={draft.anchor.kind} />
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  {onJumpToAnchor ? (
                    <button
                      type="button"
                      onClick={() => onJumpToAnchor(draft.anchor)}
                      title={anchorLabel}
                      className="block max-w-full cursor-pointer truncate font-mono text-2xs tabular-nums text-muted-foreground underline decoration-border underline-offset-2 hover:text-foreground hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {anchorLabel}
                    </button>
                  ) : (
                    <p
                      title={anchorLabel}
                      className="truncate font-mono text-2xs tabular-nums text-muted-foreground"
                    >
                      {anchorLabel}
                    </p>
                  )}
                  <p className="line-clamp-2 leading-relaxed text-foreground">{draft.note}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost-muted-destructive"
                  size="icon-xs"
                  disabled={sending}
                  aria-label={t('annotations.removeNote', 'Remove note')}
                  onClick={() => handleRemove(draft.id)}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
