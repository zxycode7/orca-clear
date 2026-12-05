import { useContext, type ComponentProps } from 'react'
import { NativeChatRoomContext } from '../../native-chat-room-context'
import { useAppStore } from '@/store'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'

export function NativeChatComposerDetails(
  props: ComponentProps<typeof NativeChatComposerWorkspace>
): React.JSX.Element | null {
  const shown = useAppStore((state) => state.settings?.nativeChatComposerDetails === true)
  const room = useContext(NativeChatRoomContext)
  return shown && !room?.conversation ? <NativeChatComposerWorkspace {...props} /> : null
}
