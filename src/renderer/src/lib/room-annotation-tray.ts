import { useCallback, useSyncExternalStore } from 'react'
import {
  ArtifactAnnotationDraftSchema,
  type ArtifactAnnotationDraft
} from '../../../shared/bots/artifact-annotation'

export const MAX_ROOM_ANNOTATIONS = 64

const EMPTY_ANNOTATIONS: readonly ArtifactAnnotationDraft[] = Object.freeze([])

const roomAnnotations = new Map<string, readonly ArtifactAnnotationDraft[]>()
const roomListeners = new Map<string, Set<() => void>>()

function roomScopeKey(hostId: string, groupId: string): string {
  const cleanHost = hostId.trim()
  const cleanGroup = groupId.trim()
  if (!cleanHost || !cleanGroup) {
    throw new Error('Room annotation scope requires non-empty hostId and groupId.')
  }
  // Tuple JSON encoding prevents delimiter collisions between hostId and groupId.
  return JSON.stringify([cleanHost, cleanGroup])
}

function notifyRoom(key: string): void {
  const listeners = roomListeners.get(key)
  if (!listeners) {
    return
  }
  for (const listener of Array.from(listeners)) {
    listener()
  }
}

export function listRoomAnnotations(
  hostId: string,
  groupId: string
): readonly ArtifactAnnotationDraft[] {
  if (!hostId.trim() || !groupId.trim()) {
    return EMPTY_ANNOTATIONS
  }
  return roomAnnotations.get(roomScopeKey(hostId, groupId)) ?? EMPTY_ANNOTATIONS
}

export function addAnnotation(
  hostId: string,
  groupId: string,
  draft: ArtifactAnnotationDraft
): readonly ArtifactAnnotationDraft[] {
  const key = roomScopeKey(hostId, groupId)
  const validated = ArtifactAnnotationDraftSchema.parse(draft)
  if (validated.groupId !== groupId.trim()) {
    throw new Error(
      `Annotation draft groupId "${validated.groupId}" does not match target room "${groupId.trim()}".`
    )
  }
  const current = roomAnnotations.get(key) ?? EMPTY_ANNOTATIONS
  const existingIndex = current.findIndex((item) => item.id === validated.id)
  if (existingIndex === -1 && current.length >= MAX_ROOM_ANNOTATIONS) {
    throw new Error(`Annotation tray limit reached (${MAX_ROOM_ANNOTATIONS} notes per room).`)
  }
  const next =
    existingIndex === -1
      ? [...current, validated]
      : current.map((item, idx) => (idx === existingIndex ? validated : item))
  const frozen = Object.freeze(next)
  roomAnnotations.set(key, frozen)
  notifyRoom(key)
  return frozen
}

export function removeAnnotation(
  hostId: string,
  groupId: string,
  annotationId: string
): readonly ArtifactAnnotationDraft[] {
  const key = roomScopeKey(hostId, groupId)
  const current = roomAnnotations.get(key)
  if (!current || !current.some((item) => item.id === annotationId)) {
    return current ?? EMPTY_ANNOTATIONS
  }
  const next = current.filter((item) => item.id !== annotationId)
  if (next.length === 0) {
    roomAnnotations.delete(key)
    notifyRoom(key)
    return EMPTY_ANNOTATIONS
  }
  const frozen = Object.freeze(next)
  roomAnnotations.set(key, frozen)
  notifyRoom(key)
  return frozen
}

export function clearRoomAnnotations(hostId: string, groupId: string): void {
  const key = roomScopeKey(hostId, groupId)
  if (!roomAnnotations.has(key)) {
    return
  }
  roomAnnotations.delete(key)
  notifyRoom(key)
}

export function subscribeRoomAnnotations(
  hostId: string,
  groupId: string,
  listener: () => void
): () => void {
  const key = roomScopeKey(hostId, groupId)
  let listeners = roomListeners.get(key)
  if (!listeners) {
    listeners = new Set()
    roomListeners.set(key, listeners)
  }
  listeners.add(listener)
  return () => {
    const active = roomListeners.get(key)
    if (!active) {
      return
    }
    active.delete(listener)
    if (active.size === 0) {
      roomListeners.delete(key)
    }
  }
}

export function useRoomAnnotations(
  hostId: string,
  groupId: string
): readonly ArtifactAnnotationDraft[] {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (!hostId.trim() || !groupId.trim()) {
        return () => {}
      }
      return subscribeRoomAnnotations(hostId, groupId, onStoreChange)
    },
    [hostId, groupId]
  )
  const getSnapshot = useCallback(() => listRoomAnnotations(hostId, groupId), [hostId, groupId])
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
