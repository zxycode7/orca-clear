import { useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { createProjectChat } from '@/lib/project-chat-create'
import { selectedChatProjectKey } from '@/lib/project-chat-selection'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { botErrorText } from '@/components/bots/bot-presentation'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { useAppStore } from '@/store'

export function directConversationWith(rooms: readonly BotGroup[], id: string) {
  return rooms.find(
    (g) =>
      !g.archived &&
      g.conversationKind === 'direct' &&
      g.members.length === 1 &&
      g.members[0].botId === id
  )
}

export function useDirectConversation(
  project: ReturnType<typeof useProjectChatDirectory>['project'],
  rooms: readonly BotGroup[],
  supported: boolean,
  open: (group: BotGroup) => void
) {
  const [sending, setSending] = useState(false)
  const openingDirect = useRef(false)
  const directMutation = useRef<{ key: string; id: string } | null>(null)
  const messageContact = async (bot: Bot) => {
    if (!project || !supported || openingDirect.current) {
      return
    }
    const existing = directConversationWith(rooms, bot.id)
    if (existing) {
      open(existing)
      return
    }
    openingDirect.current = true
    setSending(true)
    const keyOfProject = project.key
    const key = JSON.stringify([project.key, bot.id])
    if (directMutation.current?.key !== key) {
      directMutation.current = { key, id: createNonSecureContextUuid() }
    }
    await createProjectChat(project, 'direct', directMutation.current.id, {
      name: bot.name,
      botIds: [bot.id],
      replyMode: { kind: 'bot', botId: bot.id }
    })
      .then(async ({ group }) => {
        await refreshBotHostGroups(project.hostId)
        if (
          selectedChatProjectKey() === keyOfProject &&
          useAppStore.getState().activeView === 'messages'
        ) {
          open(group)
        }
      })
      .catch((error: unknown) => toast.error(botErrorText(error)))
      .finally(() => {
        openingDirect.current = false
        setSending(false)
      })
  }
  return { sending, messageContact }
}
