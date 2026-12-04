import { revealProjectChatPanel } from '@/lib/project-chat-workspace'
import { toast } from 'sonner'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { isPluginPanelTabKey } from '../../../../shared/plugins/frames/plugin-tab-key'
import type { BotGroupTurn } from '../../../../shared/bots/bot-group-schema'
import {
  PROJECT_CHAT_CITATION_PREFIX,
  projectChatCitationId
} from '../../../../shared/bots/project-chat-citation'
import { useCallback, useState, type RefObject } from 'react'
import type { LinkActionRequest } from '@/components/link-actions/link-action-request'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { NativeChatLinkContextResolver } from '../native-chat/pane/actions/native-chat-context-menu-target'
import type { NativeChatFileLinkContext } from '../native-chat/links/actions/native-chat-file-link-context'

/** What a member turn needs to send its links through the room's one popover. */
export type BotGroupRoomLinks = {
  /** The room's own handler: web links open from the room's tab, whoever wrote them. */
  onLinkClick: CommentMarkdownLinkClickHandler | undefined
  request: (request: LinkActionRequest) => void
  rootRef: RefObject<HTMLElement | null>
}

export function botGroupTurnFileOwner(turn: BotGroupTurn, roomId = ''): string {
  return turn.workspace?.workspaceId ?? (turn.memberSessionId ? roomId : turn.botId)
}

/** File links resolve against the workspace recorded on their turn. */
export function useBotGroupLinkContextFor(
  fileContexts: ReadonlyMap<string, { fileLinkContext: NativeChatFileLinkContext }>,
  roomContext: NativeChatFileLinkContext | null
): NativeChatLinkContextResolver {
  return useCallback<NativeChatLinkContextResolver>(
    (href, link) => {
      const ownerId =
        routeNativeChatHref(href).kind === 'file'
          ? link.closest('[data-group-files]')?.getAttribute('data-group-files')
          : null
      return ownerId ? (fileContexts.get(ownerId)?.fileLinkContext ?? null) : roomContext
    },
    [fileContexts, roomContext]
  )
}

export function useProjectChatMessageLink(
  group: BotGroup | undefined,
  open: CommentMarkdownLinkClickHandler | undefined
) {
  const [reference, setReference] = useState<string | null>(null)
  const onLinkClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) => {
      if (group?.projectId && href?.startsWith(PROJECT_CHAT_CITATION_PREFIX)) {
        event.preventDefault()
        setReference(projectChatCitationId(href))
        return
      }
      const tabKey = href?.startsWith('#') ? href.slice(1) : ''
      if (group?.projectId && isPluginPanelTabKey(tabKey)) {
        event.preventDefault()
        void revealProjectChatPanel(group, tabKey).catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : String(error))
        )
        return
      }
      open?.(event, href)
    },
    [group, open]
  )
  return { reference, setReference, onLinkClick }
}
