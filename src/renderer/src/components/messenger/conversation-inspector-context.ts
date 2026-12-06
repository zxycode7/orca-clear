import { createContext } from 'react'
import type { NativeChatTurnDiffFile } from '../../../../shared/native-chat/tools/native-chat-turn-diffs'

export type ConversationInspectorPage =
  | { kind: 'activity' }
  | { kind: 'commit'; fileId: string }
  | { kind: 'patch'; file: NativeChatTurnDiffFile }

export const ConversationInspectorContext = createContext<
  ((page: ConversationInspectorPage | null) => void) | null
>(null)
