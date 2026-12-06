import { getActiveSidebarWorkspaceId } from '../../../shared/workspace/identity/workspace-scope'
import { useSyncExternalStore } from 'react'
import { useAppStore } from '@/store'
import { useSelectedChatProject } from './project-chat-selection'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'

export type ConversationWorkspaceOrigin = {
  projectKey: string
  groupId: string
  roomId: string
  hostId: ExecutionHostId
  home: string
  related?: string
  workspace: string
}

let origin: ConversationWorkspaceOrigin | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function rememberConversationWorkspace(next: ConversationWorkspaceOrigin | null): void {
  const sameRoom =
    next &&
    origin &&
    next.projectKey === origin.projectKey &&
    next.groupId === origin.groupId &&
    next.roomId === origin.roomId
  const related = next?.related ?? (sameRoom ? origin?.related : undefined)
  if (
    origin === next ||
    (sameRoom &&
      origin?.related === related &&
      origin?.workspace === next?.workspace &&
      origin?.home === next?.home)
  ) {
    return
  }
  origin = next ? { ...next, related } : null
  for (const listener of listeners) {
    listener()
  }
}

export function includeConversationWorkspace(
  projectKey: string,
  roomId: string,
  workspace: string
): void {
  if (origin?.projectKey === projectKey && origin.roomId === roomId) {
    rememberConversationWorkspace({ ...origin, related: workspace })
  }
}

export function useActiveConversationWorkspace(): ConversationWorkspaceOrigin | null {
  const saved = useSyncExternalStore(
    subscribe,
    () => origin,
    () => null
  )
  const projectKey = useSelectedChatProject()
  const active = useAppStore((s) => {
    const id = getActiveSidebarWorkspaceId(s.activeWorkspaceKey, s.activeWorktreeId)
    return (
      s.activeView === 'terminal' &&
      saved?.projectKey === projectKey &&
      (s.activeWorkspaceExecutionHostId ?? 'local') === saved?.hostId &&
      (id === saved?.workspace || id === saved?.home || (id !== null && id === saved?.related))
    )
  })
  return active ? saved : null
}
