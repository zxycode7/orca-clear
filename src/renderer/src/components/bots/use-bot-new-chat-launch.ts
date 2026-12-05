import { requestProjectChat } from '@/lib/project-chat-intent'
import type { Bot, BotAgent } from '../../../../shared/bot-types'

export type BotNewChatLaunch = {
  startSideChat: (agent: BotAgent) => void
  newHomeChat: () => void
}

export function useBotNewChatLaunch(bot: Bot): BotNewChatLaunch {
  return {
    startSideChat: (agent) => requestProjectChat('direct', bot, agent),
    newHomeChat: () => requestProjectChat('direct', bot)
  }
}
