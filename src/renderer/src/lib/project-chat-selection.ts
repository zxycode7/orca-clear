import { useSyncExternalStore } from 'react'
import type { BotGroup } from '../../../shared/bots/bot-group'

const projectKey = 'orca.projectChats.selectedProject'
const roomPrefix = 'orca.projectChats.lastChat:'
const listeners = new Set<() => void>()
const fallback = new Map<string, string>()

export function projectChatKey(hostId: string, id: string): string {
  return JSON.stringify([hostId, id])
}

function read(key: string): string | null {
  try {
    return fallback.get(key) ?? localStorage.getItem(key)
  } catch {
    return fallback.get(key) ?? null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
    fallback.delete(key)
  } catch {
    fallback.set(key, value)
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  window.addEventListener('storage', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', listener)
  }
}

export const selectedChatProjectKey = () => read(projectKey)
export const useSelectedChatProject = () =>
  useSyncExternalStore(subscribe, selectedChatProjectKey, () => null)

export function selectChatProject(key: string): void {
  if (selectedChatProjectKey() !== key) {
    write(projectKey, key)
    for (const listener of listeners) {
      listener()
    }
  }
}

export const lastProjectRoom = (key: string): string | null => read(roomPrefix + key)

export function rememberProjectRoom(group: BotGroup): void {
  if (group.projectId) {
    const key = projectChatKey(group.hostId, group.projectId)
    write(roomPrefix + key, group.id)
    selectChatProject(key)
  }
}

export const hasUsedProjectHome = (): boolean => read('orca.clear.projectHome.v2') === '1'
export const markProjectHomeUsed = (): void => write('orca.clear.projectHome.v2', '1')

export function chatRoomDraftKey(roomId: string, hostId?: string): string {
  return hostId && hostId !== 'local'
    ? `bot-group:${encodeURIComponent(hostId)}:${roomId}`
    : `bot-group:${roomId}`
}

const foldKey = 'orca.messenger.foldReplies'
const directoryKey = 'orca.messenger.directoryWidth'

function savePreference(key: string, value: string): void {
  write(key, value)
  for (const listener of listeners) {
    listener()
  }
}

export function useFoldChatReplies(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => read(foldKey) !== 'false',
    () => true
  )
}

export const setFoldChatReplies = (fold: boolean): void => savePreference(foldKey, String(fold))

export function useMessengerDirectoryWidth(): number {
  return useSyncExternalStore(
    subscribe,
    () => Math.min(480, Math.max(224, Number(read(directoryKey)) || 288)),
    () => 288
  )
}

export const saveMessengerDirectoryWidth = (width: number): void =>
  savePreference(directoryKey, String(width))
