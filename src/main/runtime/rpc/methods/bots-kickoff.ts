import { BotChat } from '../../../../shared/rpc-contract/bots-params'
import type { Bot } from '../../../../shared/bot-types'
import { botFirstKickoff } from '../../../../shared/bots/bot-import'
import { retryBotKickoff } from '../../../bots/bot-kickoff-retry'
import { BotSessionRefusedError } from '../../../bots/bot-session-refused-error'
import { requireStructuredHost, runtimeBotChats } from '../../../bots/bot-chat-session'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../core'

/** A kickoff retry reads each send's fingerprint first, and the chat from its start only once that
 *  shows Orca's kickoff (and, on Try again, the owner's sends to check none reached the agent).
 *  Naming every send keeps a refused one that left no row. */
function kickoffReads(runtime: RpcContext['runtime']) {
  const reads = async (id: string) => (await requireStructuredHost(runtime)).journalReads(id)
  return {
    fingerprints: async (id: string) => (await reads(id)).sendFingerprints(),
    snapshot: async (id: string, sends: readonly string[]) =>
      (
        await (
          await reads(id)
        ).operationWindow({
          afterSequence: 0,
          operationIds: sends,
          withoutToolOutput: true
        })
      ).snapshot
  }
}

export async function sendOfferKickoff(runtime: RpcContext['runtime'], bot: Bot) {
  if (!bot.firstRun) {
    return
  }
  runtime.bots.assertEnabled()
  if (bot.chatSessionId && (await kickoffReads(runtime).fingerprints(bot.chatSessionId)).length) {
    return
  }
  const { outcome } = await runtimeBotChats(runtime).sendToChat(
    bot.id,
    botFirstKickoff(bot),
    'bot-created'
  )
  if (outcome.kind === 'refused') {
    throw new BotSessionRefusedError(bot.agent, outcome.refusal)
  }
}

export const BOT_KICKOFF_METHODS = [
  defineMethod({
    name: 'bots.chat.open',
    permission: 'workspace',
    params: BotChat,
    handler: async (params, { runtime }) => {
      runtime.bots.assertEnabled()
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new Error('bot_not_found')
      }
      if (!bot.chatSessionId) {
        throw new Error('Select a registered project folder before starting a chat.')
      }
      return { sessionId: bot.chatSessionId }
    }
  }),
  defineMethod({
    name: 'bots.kickoff.retry',
    permission: 'workspace',
    params: BotChat,
    // A new bot's Try again: its first turn ended without a word.
    handler: async (params, { runtime }) => {
      runtime.bots.assertEnabled()
      const bot = runtime.bots.list().find((entry) => entry.id === params.botId)
      if (!bot) {
        throw new InvalidArgumentError('bot_not_found')
      }
      const chats = runtimeBotChats(runtime)
      const retried = await retryBotKickoff(
        bot,
        {
          ...kickoffReads(runtime),
          send: (botId) => chats.sendToChat(botId, botFirstKickoff(bot), 'bot-created')
        },
        true
      )
      return { retried }
    }
  })
]
