import { useEffect, useRef } from 'react'
import { readNativeChatDraftCache } from '@/components/native-chat/drafts/native-chat-draft-views'
import { chatRoomDraftKey } from '@/lib/project-chat-selection'
import {
  createRoomViewHibernationManager,
  type RoomViewHibernationManager
} from '@/lib/room-view-hibernation'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { clearRoomLivingCanvasCache } from './RoomLivingCanvas'

type ActiveRoomSnapshot = {
  key: string
  draftKey: string
}

function hibernationRoomKey(hostId: string, roomId: string): string {
  return JSON.stringify([hostId, roomId])
}

/**
 * Tracks active project rooms with a 1-active + 2-warm LRU hibernation policy, releasing
 * cold transient caches (such as cached Living Canvas payloads) while keeping drafts and unread counts.
 */
export function useRoomHibernation({
  active,
  room,
  roomId,
  rooms
}: {
  active: boolean
  room: BotGroup | null | undefined
  roomId: string | undefined
  rooms: readonly BotGroup[]
}): void {
  const managerRef = useRef<RoomViewHibernationManager | null>(null)
  const previousActiveRef = useRef<ActiveRoomSnapshot | null>(null)
  const releasersRef = useRef<Map<string, () => void>>(new Map())
  const lastActivityRef = useRef<Map<string, number>>(new Map())

  const ensureManager = (): RoomViewHibernationManager => {
    managerRef.current ??= createRoomViewHibernationManager()
    return managerRef.current
  }

  useEffect(() => {
    const manager = ensureManager()
    const stopSweep = manager.startPeriodicSweep()
    const releasers = releasersRef.current
    const lastActivity = lastActivityRef.current
    return () => {
      stopSweep()
      manager.dispose()
      managerRef.current = null
      previousActiveRef.current = null
      releasers.clear()
      lastActivity.clear()
    }
  }, [])

  const activeHostId = active ? room?.hostId : undefined
  const activeGroupId = active ? room?.id : undefined
  const activeRoomName = active ? room?.name : undefined
  const activeRoomActivityAt = active ? (room?.latest?.at ?? room?.createdAt) : undefined
  const activeEntityId = active && room ? (roomId ?? room.id) : undefined

  useEffect(() => {
    const manager = ensureManager()
    const previous = previousActiveRef.current
    if (previous) {
      manager.setDraft(previous.key, readNativeChatDraftCache(previous.draftKey))
    }
    if (!activeHostId || !activeGroupId || !activeEntityId) {
      previousActiveRef.current = null
      return
    }
    const key = hibernationRoomKey(activeHostId, activeEntityId)
    const draftKey = chatRoomDraftKey(activeEntityId, activeHostId)
    manager.activateRoom(key, {
      title: activeRoomName,
      lastActivityAtMs: activeRoomActivityAt ?? Date.now()
    })
    manager.setDraft(key, readNativeChatDraftCache(draftKey))
    manager.clearUnread(key)

    let release = releasersRef.current.get(key)
    if (!release) {
      release = () => clearRoomLivingCanvasCache(activeHostId, activeGroupId)
      releasersRef.current.set(key, release)
    }
    manager.attachHeavyViewReleaser(key, release)
    previousActiveRef.current = { key, draftKey }
  }, [activeEntityId, activeGroupId, activeHostId, activeRoomActivityAt, activeRoomName])

  useEffect(() => {
    const manager = ensureManager()
    const activeKey = previousActiveRef.current?.key ?? null
    for (const candidate of rooms) {
      const key = hibernationRoomKey(candidate.hostId, candidate.id)
      const activityAt = candidate.latest?.at ?? candidate.createdAt
      const priorAt = lastActivityRef.current.get(key)
      lastActivityRef.current.set(key, activityAt)
      manager.updateMetadata(key, { title: candidate.name, lastActivityAtMs: activityAt })
      if (priorAt !== undefined && activityAt > priorAt && key !== activeKey) {
        manager.incrementUnread(key, 1)
      }
    }
  }, [rooms])
}
