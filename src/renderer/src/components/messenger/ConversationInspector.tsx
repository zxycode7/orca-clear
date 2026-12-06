import { ConversationAgenda } from './ConversationAgenda'
import { Suspense, useState, useRef, useLayoutEffect } from 'react'
import { CalendarDays, Activity, FileDiff, Maximize2, Minimize2, GitBranch, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CombinedDiffViewer } from '@/components/editor/editor-lazy-views'
import { TurnDiffFilePatches } from '@/components/native-chat/tools/diffs/NativeChatTurnDiffRollup'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import { ConversationActivity } from './ConversationActivity'
import { MessengerColumn } from './MessengerColumn'
import type { ConversationInspectorPage } from './conversation-inspector-context'

export function ConversationInspector({
  page,
  data,
  sessions,
  threadId,
  onRead,
  onClose
}: {
  page: Exclude<ConversationInspectorPage, { kind: 'library' }>
  data: BotGroupTranscript
  sessions: ReadonlyMap<string, BotGroupSession>
  threadId?: string
  onRead: (id: string) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const [width, setWidth] = useState(page.kind === 'commit' || page.kind === 'patch' ? 650 : 378)
  const [expanded, setExpanded] = useState(false)
  const aside = useRef<HTMLElement>(null)
  const returnFocus = useRef(document.activeElement)
  const closePanel = () => {
    onClose()
    const trigger = returnFocus.current
    if (trigger instanceof HTMLElement && trigger.isConnected) {
      trigger.focus({ preventScroll: true })
    }
  }
  useLayoutEffect(() => {
    aside.current?.focus({ preventScroll: true })
  }, [])
  const [wide, setWide] = useState(false)
  useLayoutEffect(() => {
    const node = aside.current
    if (!node || page.kind !== 'commit') {
      return
    }
    const measure = () => setWide(node.clientWidth >= 550)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [page.kind])
  const file = useAppStore((state) =>
    page.kind === 'commit' ? state.openFiles.find((f) => f.id === page.fileId) : undefined
  )
  const title =
    page.kind === 'agenda'
      ? t('agenda.title', 'Agenda')
      : page.kind === 'activity'
        ? t('room.workProgress', 'Work progress')
        : t('room.codeReview', 'Code review')
  return (
    <MessengerColumn
      side="right"
      width={width}
      min={280}
      max={840}
      onResize={setWidth}
      label={t('messenger.resizeDetails', 'Resize detail panel')}
      className={expanded ? 'room-inspector room-inspector-expanded' : 'room-inspector'}
    >
      <aside
        ref={aside}
        aria-label={title}
        className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
            event.stopPropagation()
            closePanel()
          }
        }}
        tabIndex={-1}
      >
        <header className="flex min-h-14 shrink-0 items-center gap-2 border-b px-4">
          {page.kind === 'agenda' ? (
            <CalendarDays className="size-4 text-muted-foreground" />
          ) : page.kind === 'activity' ? (
            <Activity className="size-4 text-muted-foreground" />
          ) : (
            <FileDiff className="size-4 text-muted-foreground" />
          )}
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h3>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={
              expanded
                ? t('room.restorePane', 'Restore panel width')
                : t('room.expandPane', 'Expand panel')
            }
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('room.closePanel', 'Close panel')}
            onClick={closePanel}
          >
            <X />
          </Button>
        </header>
        {file?.commitCompare && (
          <div className="room-review-meta">
            <code>{file.commitCompare.compareRef}</code>
            {data.group.taskWorkspace?.kind === 'git' && (
              <span className="flex min-w-0 items-center gap-1">
                <GitBranch className="size-3.5" />
                <span className="truncate">{data.group.taskWorkspace.branch}</span>
              </span>
            )}
          </div>
        )}
        {page.kind === 'agenda' ? (
          <ConversationAgenda
            key={page.plan}
            initialPlan={page.plan}
            data={data}
            threadId={threadId}
            onRead={onRead}
          />
        ) : page.kind === 'activity' ? (
          <ConversationActivity
            data={data}
            sessions={sessions}
            threadId={threadId}
            onRead={onRead}
          />
        ) : page.kind === 'patch' ? (
          <div className="scrollbar-sleek min-h-0 overflow-auto p-3">
            <p className="mb-2 break-all font-mono text-xs">{page.file.path}</p>
            <TurnDiffFilePatches file={page.file} />
          </div>
        ) : file ? (
          <Suspense fallback={null}>
            <CombinedDiffViewer
              roomReview={wide ? 'wide' : 'compact'}
              initialPath={page.kind === 'commit' ? page.path : undefined}
              key={file.id}
              file={file}
              viewStateKey={`messenger:${data.group.hostId}:${data.group.id}:${file.id}`}
            />
          </Suspense>
        ) : (
          <p role="status" className="p-4 text-sm text-muted-foreground">
            {t('messenger.reviewClosed', 'This review was closed.')}
          </p>
        )}
      </aside>
    </MessengerColumn>
  )
}
