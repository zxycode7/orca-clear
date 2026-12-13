import { Suspense, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, Network, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { CombinedDiffViewer } from '@/components/editor/editor-lazy-views'
import { TurnDiffFilePatches } from '@/components/native-chat/tools/diffs/NativeChatTurnDiffRollup'
import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import { currentRoomAgenda } from '../../../../shared/bots/project-agenda'
import { AgendaDagWarRoom } from './AgendaDagWarRoom'
import { AnnotationTray } from './AnnotationTray'
import { ConversationActivity } from './ConversationActivity'
import { ConversationAgenda } from './ConversationAgenda'
import { EvidenceBundleView } from './EvidenceBundleView'
import { MessengerColumn } from './MessengerColumn'
import { RoomSurfaceModeSwitcher } from './RoomSurfaceModeSwitcher'
import { TechnicalMetaChip } from './TechnicalMetaChip'
import {
  ConversationInspectorContext,
  type ConversationInspectorPage,
  type RoomSurfaceMode
} from './conversation-inspector-context'
import { useLivingCanvasActions } from './use-living-canvas-actions'

export type RoomLivingCanvasPage = Exclude<ConversationInspectorPage, { kind: 'library' }>

const lastCanvasPageByRoom = new Map<string, RoomLivingCanvasPage>()
let pendingReturnFocusTarget: HTMLElement | null = null

export function clearRoomLivingCanvasCache(hostId: string, groupId: string): void {
  lastCanvasPageByRoom.delete(`${hostId}:${groupId}`)
}

function defaultWidthForPage(page: RoomLivingCanvasPage): number {
  if (page.kind === 'war-room') {
    return 720
  }
  if (page.kind === 'evidence' || page.kind === 'commit' || page.kind === 'patch') {
    return 650
  }
  return 396
}

export function RoomLivingCanvas({
  page,
  data,
  sessions,
  threadId,
  onRead,
  onClose,
  onSelectPage
}: {
  page: RoomLivingCanvasPage
  data: BotGroupTranscript
  sessions: ReadonlyMap<string, BotGroupSession>
  threadId?: string
  onRead: (id: string) => void
  onClose: () => void
  onSelectPage?: (page: ConversationInspectorPage | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const inspectFromContext = useContext(ConversationInspectorContext)
  const selectPage = onSelectPage ?? inspectFromContext
  const allBots = useBots()
  const roomKey = `${data.group.hostId}:${data.group.id}`

  const [width, setWidth] = useState(() => defaultWidthForPage(page))
  const [expanded, setExpanded] = useState(false)
  const [wide, setWide] = useState(false)
  const aside = useRef<HTMLElement>(null)

  if (page.kind !== 'war-room') {
    lastCanvasPageByRoom.set(roomKey, page)
  }

  useLayoutEffect(() => {
    const active = document.activeElement
    if (active instanceof HTMLElement && !active.closest('[data-room-living-canvas]')) {
      pendingReturnFocusTarget = active
    }
    aside.current?.focus({ preventScroll: true })
  }, [])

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

  const closePanel = () => {
    const trigger = pendingReturnFocusTarget
    pendingReturnFocusTarget = null
    onClose()
    if (trigger && trigger.isConnected) {
      trigger.focus({ preventScroll: true })
    }
  }

  const file = useAppStore((state) =>
    page.kind === 'commit' ? state.openFiles.find((f) => f.id === page.fileId) : undefined
  )
  const roomBots = useMemo(
    () =>
      allBots.filter(
        (bot) =>
          bot.hostId === data.group.hostId &&
          data.group.members.some((member) => member.botId === bot.id)
      ),
    [allBots, data.group.hostId, data.group.members]
  )
  const trayMembers = useMemo(
    () => roomBots.map((bot) => ({ id: bot.id, name: bot.name })),
    [roomBots]
  )

  const selectedAgenda =
    page.kind === 'war-room'
      ? (data.agendas?.find((entry) => entry.id === page.planId) ?? currentRoomAgenda(data.agendas))
      : undefined
  const activeMode: RoomSurfaceMode = page.kind === 'war-room' ? 'war-room' : 'canvas'

  const actions = useLivingCanvasActions({ group: data.group, threadId, selectPage })

  const handleModeChange = (nextMode: RoomSurfaceMode) => {
    if (nextMode === 'focus') {
      closePanel()
      return
    }
    if (nextMode === 'war-room') {
      selectPage?.({ kind: 'war-room', planId: selectedAgenda?.id })
      return
    }
    const fallback: RoomLivingCanvasPage =
      lastCanvasPageByRoom.get(roomKey) ??
      (data.agendas?.length ? { kind: 'agenda' } : { kind: 'activity' })
    selectPage?.(fallback)
  }

  const title =
    page.kind === 'evidence'
      ? t('evidence.title', 'Evidence bundle')
      : page.kind === 'war-room'
        ? t('warRoom.title', 'War Room')
        : page.kind === 'agenda'
          ? t('agenda.title', 'Agenda')
          : page.kind === 'activity'
            ? t('room.workProgress', 'Work progress')
            : t('room.codeReview', 'Code review')

  return (
    <MessengerColumn
      side="right"
      width={width}
      min={300}
      max={page.kind === 'war-room' ? 980 : 900}
      onResize={setWidth}
      label={t('messenger.resizeDetails', 'Resize detail panel')}
      className={expanded ? 'room-inspector room-inspector-expanded' : 'room-inspector'}
    >
      <aside
        ref={aside}
        data-room-living-canvas=""
        data-surface-mode={activeMode}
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
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b border-border px-3">
          <RoomSurfaceModeSwitcher mode={activeMode} onChange={handleModeChange} />
          <h3 className="min-w-0 flex-1 truncate text-right text-xs font-medium text-muted-foreground">
            {title}
          </h3>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={
              expanded
                ? t('room.restorePane', 'Restore panel width')
                : t('room.expandPane', 'Expand panel')
            }
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <Minimize2 /> : <Maximize2 />}
          </Button>
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={t('room.closePanel', 'Close panel')}
            onClick={closePanel}
          >
            <X />
          </Button>
        </header>

        {file?.commitCompare && (
          <div className="room-review-meta">
            <TechnicalMetaChip kind="commit" value={file.commitCompare.compareRef} />
            {data.group.taskWorkspace?.kind === 'git' && (
              <TechnicalMetaChip kind="branch" value={data.group.taskWorkspace.branch} />
            )}
          </div>
        )}

        {page.kind === 'evidence' ? (
          <EvidenceBundleView
            bundle={page.bundle}
            onAccept={actions.acceptEvidence}
            onExportHtml={actions.exportEvidence}
            onRequestRework={actions.requestRework}
            onOpenRiskFile={actions.openRiskFile}
          />
        ) : page.kind === 'war-room' ? (
          selectedAgenda ? (
            <AgendaDagWarRoom
              key={selectedAgenda.id}
              plan={selectedAgenda.agenda}
              runs={data.projectRuns}
              bots={roomBots}
              onReadReport={onRead}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center">
              <Network aria-hidden="true" className="size-5 text-muted-foreground" />
              <p className="text-xs text-muted-foreground">
                {t('warRoom.noAgenda', 'No active agenda DAG in this room yet.')}
              </p>
              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={() => selectPage?.({ kind: 'agenda' })}
              >
                {t('agenda.open', 'Open agenda')}
              </Button>
            </div>
          )
        ) : page.kind === 'agenda' ? (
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
          <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-3">
            <p className="mb-2 break-all font-mono text-xs">{page.file.path}</p>
            <TurnDiffFilePatches file={page.file} />
          </div>
        ) : file ? (
          <Suspense fallback={null}>
            <CombinedDiffViewer
              roomReview={wide ? 'wide' : 'compact'}
              initialPath={page.path}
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

        <AnnotationTray
          hostId={data.group.hostId}
          groupId={data.group.id}
          members={trayMembers}
          variant="docked"
          onSendBatch={actions.sendAnnotations}
        />
      </aside>
    </MessengerColumn>
  )
}
