import type { BotGroup } from '../../../src/shared/bots/bot-group'
import type { BotGroupTranscriptAction } from '../../../src/shared/bots/bot-group-transcript'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { randomV4Uuid } from '../platform/random-v4-uuid'
import { reserveMobileProjectPost } from '../session/native-chat/composer/drafts/mobile-project-chat-pending-post'
import { botFailureMessage } from './bot-failure-message'
import { groupSend } from './bot-group-operations'
import type { useMobileBotGroupDraft } from './use-mobile-bot-group-draft'
import type { useBotDraftImages } from './use-bot-draft-images'

export async function sendMobileBotGroupPost({
  client,
  group,
  threadId,
  text,
  composerDraft,
  photos,
  apply,
  setError
}: {
  client: RpcClient
  group: BotGroup | undefined
  threadId: string | undefined
  text: string
  composerDraft: ReturnType<typeof useMobileBotGroupDraft>
  photos: ReturnType<typeof useBotDraftImages>
  apply: (action: BotGroupTranscriptAction) => void
  setError: (message: string | null) => void
}) {
  if (!group || group.archived) {
    return false
  }
  const editGeneration = composerDraft.getEditGeneration()
  const sent = photos.images
  const attempt = group.projectId
    ? reserveMobileProjectPost(
        composerDraft.key,
        text,
        sent.map((image) => image.path),
        randomV4Uuid
      )
    : null
  if (!attempt) {
    composerDraft.clearForSend(text)
    photos.clearSent(sent.map((image) => image.id))
  }
  try {
    const result = groupSend.interpret(
      await groupSend.request(client, {
        groupId: group.id,
        revision: group.revision,
        threadId,
        messageId: attempt?.id ?? randomV4Uuid(),
        text,
        ...(sent.length > 0 ? { images: sent.map((image) => image.path) } : {})
      })
    )
    if (attempt) {
      attempt.acknowledge()
      if (composerDraft.getEditGeneration() === editGeneration) {
        composerDraft.clearForSend(text)
      }
      photos.clearSent(sent.map((image) => image.id))
    }
    apply({ kind: 'sent', message: result.message })
    setError(null)
    return true
  } catch (error) {
    if (!attempt) {
      composerDraft.restoreRefused(text)
      photos.returnRefused(sent)
    }
    setError(botFailureMessage(error) ?? String(error))
    return false
  }
}
