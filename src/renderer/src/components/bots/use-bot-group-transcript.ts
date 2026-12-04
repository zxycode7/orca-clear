import { useEffect, useEffectEvent, useMemo, useRef, useSyncExternalStore } from 'react'
import { createStore } from 'zustand/vanilla'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { BotRef } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { botGroupRoomConcerned } from '../../../../shared/bots/bot-change-scope'
import type { BotGroupReplyRefresh } from '../../../../shared/bots/bot-group-command-schemas'
import {
  botGroupReplyRefresh,
  reduceBotGroupTranscript,
  type BotGroupTranscript,
  type BotGroupTranscriptAction
} from '../../../../shared/bots/bot-group-transcript'

function readPage(
  group: BotRef,
  threadId: string | undefined,
  beforeSequence?: number,
  replyRefresh?: BotGroupReplyRefresh
): Promise<BotGroupTranscript> {
  return callBotGroupRpc(group, 'bots.groups.read', {
    groupId: group.id,
    threadId,
    beforeSequence,
    replyRefresh
  })
}

/** The room's transcript while visible: re-read on each host groups change that names this room (or
 *  names none), older pages on request.
 *  A thread's room is read when `threadId` is set. */
export function useBotGroupTranscript(
  group: BotRef | undefined,
  threadId: string | undefined,
  isVisible: boolean,
  setError: (message: string | null) => void
) {
  const earlierReads = useRef(0)
  const groupId = group?.id
  const hostId = group?.hostId
  const { store, apply } = useMemo(() => {
    const store = createStore<BotGroupTranscript | null>(() => null)
    const apply = (action: BotGroupTranscriptAction) => {
      const room = action.kind === 'sent' ? action.message : null
      const owner =
        action.kind === 'group' ? action.group : 'page' in action ? action.page.group : null
      if (
        (room && (room.groupId !== groupId || room.threadId !== threadId)) ||
        (owner && (owner.id !== groupId || owner.hostId !== hostId))
      ) {
        return
      }
      store.setState((current) => reduceBotGroupTranscript(current, action), true)
    }
    return { store, apply }
  }, [groupId, hostId, threadId])
  const data = useSyncExternalStore(store.subscribe, store.getState)
  const replyRefresh = useEffectEvent((id: string, thread: string | undefined) =>
    botGroupReplyRefresh(data?.group.hostId === hostId ? data : null, id, thread)
  )
  useEffect(() => {
    if (!groupId || !hostId || !isVisible) {
      return
    }
    const ref = { hostId, id: groupId }
    let closed = false
    let request = 0
    const read = () => {
      const current = ++request
      void readPage(ref, threadId, undefined, replyRefresh(groupId, threadId))
        .then((page) => {
          if (!closed && request === current) {
            apply({ kind: 'recent', page, loadingEarlier: earlierReads.current > 0 })
            setError(null)
          }
        })
        .catch((error: unknown) => !closed && setError(String(error)))
    }
    read()
    const stopPosts =
      hostId === 'local'
        ? window.api.botChanges?.onProjectPost?.((post) => {
            if (post.message.groupId === groupId && post.message.threadId === threadId) {
              apply({ kind: 'posted', post })
            }
          })
        : undefined
    const stopListening = onBotsChanged(
      (_host, scope) => {
        if (botGroupRoomConcerned(scope, groupId)) {
          read()
        }
      },
      hostId,
      { kinds: ['groups'] }
    )
    return () => {
      closed = true
      stopListening()
      stopPosts?.()
    }
  }, [apply, groupId, hostId, threadId, isVisible, setError])
  const loadEarlier = () => {
    if (data?.hasEarlier) {
      earlierReads.current += 1
      void readPage(data.group, threadId, data.messages[0]?.sequence)
        .then((page) => apply({ kind: 'earlier', page, loadingEarlier: earlierReads.current > 1 }))
        .catch((error: unknown) => setError(String(error)))
        .finally(() => {
          earlierReads.current -= 1
        })
    }
  }
  return { data, apply, loadEarlier }
}
