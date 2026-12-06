import { Suspense, useState } from 'react'
import { Activity, FileDiff, X } from 'lucide-react'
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
  page: ConversationInspectorPage
  data: BotGroupTranscript
  sessions: ReadonlyMap<string, BotGroupSession>
  threadId?: string
  onRead: (id: string) => void
  onClose: () => void
}) {
  const t = useTranslate()
  const [width, setWidth] = useState(440)
  const file = useAppStore((state) =>
    page.kind === 'commit' ? state.openFiles.find((f) => f.id === page.fileId) : undefined
  )
  const title =
    page.kind === 'activity'
      ? t('messenger.roomActivity', 'Tasks and context')
      : t('messenger.changes', 'Changes')
  return (
    <MessengerColumn
      side="right"
      width={width}
      min={280}
      max={840}
      onResize={setWidth}
      label={t('messenger.resizeDetails', 'Resize detail panel')}
      className="relative flex min-h-0 shrink-0 flex-col border-l bg-background"
    >
      <aside
        aria-label={title}
        className="flex min-h-0 min-w-0 flex-1 flex-col"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented && !event.nativeEvent.isComposing) {
            onClose()
          }
        }}
        tabIndex={-1}
      >
        <header className="flex min-h-14 shrink-0 items-center gap-2 border-b px-4">
          {page.kind === 'activity' ? (
            <Activity className="size-4 text-muted-foreground" />
          ) : (
            <FileDiff className="size-4 text-muted-foreground" />
          )}
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</h3>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('common.close', 'Close')}
            onClick={onClose}
          >
            <X />
          </Button>
        </header>
        {page.kind === 'activity' ? (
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
