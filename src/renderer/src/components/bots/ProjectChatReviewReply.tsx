import { chatRoomDraftKey } from '@/lib/project-chat-selection'
import { useContext, useState } from 'react'
import { ConversationInspectorContext } from '@/components/messenger/conversation-inspector-context'
import { MessageSquareQuote } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { toast } from 'sonner'
import type { TaskChatReviewOrigin } from '@/store/slices/editor/types/open-file'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroupRoom } from '@/lib/bot-group-catalog'
import { readBotGroupsForOpen } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { projectChatCitation } from '../../../../shared/bots/project-chat-citation'
import type { DiffComment } from '../../../../shared/file-review/diff-comment-types'
import { formatDiffComments } from '../../../../shared/file-review/diff-comments-format'
import {
  appendNativeChatDraftCache,
  readNativeChatDraftCache
} from '../native-chat/drafts/native-chat-draft-views'

export function ProjectChatReviewReply({
  origin,
  commit,
  workspaceId,
  comments
}: {
  origin: TaskChatReviewOrigin
  commit: string
  workspaceId: string
  comments: readonly DiffComment[]
}) {
  const inspect = useContext(ConversationInspectorContext)
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const notes = comments.filter((note) => note.diffIdentity === `commit:${commit}`)
  if (!notes.length) {
    return null
  }
  const addNotes = async () => {
    const groups = await readBotGroupsForOpen(origin.hostId)
    const group = groups?.find(
      (room) => room.id === origin.groupId && room.taskWorkspace?.workspaceId === workspaceId
    )
    if (!group || group.archived) {
      throw new Error(
        t(
          'projectChats.cannotQuoteReview',
          'Open or restore the original task chat before quoting these notes.'
        )
      )
    }
    const label = botGroupRoomLabel(group, origin.roomId === group.id ? undefined : origin.roomId)
    if (!(await openBotGroupRoom(group, origin.roomId, label))) {
      return
    }
    const scope = chatRoomDraftKey(origin.roomId, origin.hostId)
    const source = projectChatCitation(commit, origin.deliveryId)
    const lines = formatDiffComments(notes)
      .split('\n')
      .map((line) => `> ${line}`)
    const body = [source, ...lines].join('\n')
    if (!readNativeChatDraftCache(scope).includes(body)) {
      appendNativeChatDraftCache(scope, body)
    }
    inspect?.(null)
  }
  const quote = () => {
    setBusy(true)
    void addNotes()
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : String(error))
      )
      .finally(() => setBusy(false))
  }
  const label = t('projectChats.quoteReview', 'Quote line notes in chat')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-xs" variant="ghost" aria-label={label} disabled={busy} onClick={quote}>
          <MessageSquareQuote />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
