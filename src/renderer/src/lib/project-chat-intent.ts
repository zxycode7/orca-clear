import { useSyncExternalStore } from 'react'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { useAppStore } from '@/store'

type ChatIntent =
  | {
      kind: 'task' | 'direct'
      bot?: Pick<Bot, 'id' | 'hostId'>
      agent?: BotAgent
      draft?: string
      resume?: boolean
    }
  | { kind: 'adopt'; group: BotGroup; bot?: never; agent?: never; draft?: never; resume?: never }
let pending: ChatIntent | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
const read = () => pending
export const useProjectChatIntent = () => useSyncExternalStore(subscribe, read, () => null)

export function requestProjectChat(
  kind: 'task' | 'direct',
  bot?: Pick<Bot, 'id' | 'hostId'>,
  agent?: BotAgent,
  options?: { draft?: string; resume?: boolean }
): void {
  pending = { kind, bot, agent, ...options }
  useAppStore.getState().setActiveView('messages')
  for (const listener of listeners) {
    listener()
  }
}

export function clearProjectChatIntent(): void {
  pending = null
  for (const listener of listeners) {
    listener()
  }
}

export function requestProjectChatAdoption(group: BotGroup): void {
  pending = { kind: 'adopt', group }
  useAppStore.getState().setActiveView('messages')
  for (const listener of listeners) {
    listener()
  }
}
