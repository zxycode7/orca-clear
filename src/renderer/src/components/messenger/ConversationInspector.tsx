import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import { RoomLivingCanvas, type RoomLivingCanvasPage } from './RoomLivingCanvas'

export function ConversationInspector({
  page,
  data,
  sessions,
  threadId,
  onRead,
  onClose
}: {
  page: RoomLivingCanvasPage
  data: BotGroupTranscript
  sessions: ReadonlyMap<string, BotGroupSession>
  threadId?: string
  onRead: (id: string) => void
  onClose: () => void
}): React.JSX.Element {
  return (
    <RoomLivingCanvas
      page={page}
      data={data}
      sessions={sessions}
      threadId={threadId}
      onRead={onRead}
      onClose={onClose}
    />
  )
}
