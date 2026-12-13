import { createContext } from 'react'
import type { EvidenceBundle } from '../../../../shared/bots/evidence-bundle'
import type { NativeChatTurnDiffFile } from '../../../../shared/native-chat/tools/native-chat-turn-diffs'

export type RoomSurfaceMode = 'focus' | 'canvas' | 'war-room'

export type ConversationInspectorPage =
  | { kind: 'agenda'; plan?: string }
  | { kind: 'activity' }
  | { kind: 'library' }
  | { kind: 'commit'; fileId: string; path?: string }
  | { kind: 'patch'; file: NativeChatTurnDiffFile }
  | { kind: 'evidence'; bundle: EvidenceBundle }
  | { kind: 'war-room'; planId?: string }

export const ConversationInspectorContext = createContext<
  ((page: ConversationInspectorPage | null) => void) | null
>(null)
