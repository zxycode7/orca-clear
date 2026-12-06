import { approveAgenda } from './project-agenda-runtime'
import { createHash } from 'node:crypto'
import { readChatProject } from './bot-chat-project'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import type { z } from 'zod'
import type { BotGroupMessage, BotGroupSend } from '../../shared/bots/bot-group'
import { botGroupAudience } from '../../shared/bots/bot-group-mentions'
import { nameBotGroupThreadFromPost } from './bot-group-thread-rename'
import { stripSentImagePromptMarkers } from '../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import {
  getAgentSessionAttachmentClaimer,
  getAgentSessionAttachmentStore
} from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import { hasAttachmentStoreReference } from './bot-attachment-images'
import { admitBotGroupMessageAttachments, botGroupMessageSummary } from './bot-group-attachments'
import { requireGroupBots } from './bot-group-membership'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import { deliverRemoteAsks } from './bot-group-remote'
import { remoteAsksFor } from './bot-group-remote-question'
import { deliverTurn } from './bot-group-delivery'

export type SendBotGroupMessageOptions = {
  /** This host's own window sent: local dropped images are copied into the store. */
  local?: boolean
}

export async function sendBotGroupMessage(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupSend>,
  options: SendBotGroupMessageOptions = {}
): Promise<BotGroupMessage> {
  // The remote questions of a post stored by this call; a replayed send dispatches none.
  let agendaPosts: BotGroupMessage[] = []
  let remoteBodies: Map<string, string> | null = null
  // Original ordered refs survive the comparison even when a dropped local file was copied to an upload.
  const requestFingerprint = () =>
    createHash('sha256')
      .update(
        JSON.stringify([
          input.groupId,
          input.threadId ?? null,
          input.text,
          input.images ?? [],
          ...(input.whenBusy ? [input.whenBusy] : []),
          ...(input.agendaAction ? [input.agendaAction] : [])
        ])
      )
      .digest('hex')
  const message = await runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const existing = groups.store.message(input.messageId)
    if (existing) {
      if (
        (existing.requestFingerprint !== undefined &&
          existing.requestFingerprint !== requestFingerprint()) ||
        existing.groupId !== input.groupId ||
        existing.threadId !== input.threadId ||
        existing.text !== input.text ||
        (existing.images?.length ?? 0) !== (input.images?.length ?? 0)
      ) {
        throw new BotFailureError('groupMessageIdReused')
      }
      return existing
    }
    const group = groups.store.room(input.groupId, input.threadId)
    if (group.archived) {
      throw new Error('Restore this archived project chat before sending a message.')
    }
    if (group.revision !== input.revision) {
      throw new BotFailureError('groupChangedBeforeSend')
    }
    await readChatProject(groups.runtime, group)
    if (group.members.length === 0) {
      throw new BotFailureError('groupEmptyBeforeSend')
    }
    const bots = requireGroupBots(
      groups,
      group.members.map((member) => member.botId)
    )
    const requestedImages = input.images ?? []
    const action = input.agendaAction
    if (
      action &&
      (!group.projectId || group.conversationKind !== 'task' || requestedImages.length)
    ) {
      throw new Error('Agendas require a project group conversation and a text request.')
    }
    if (action?.kind === 'approve') {
      const { receipt, posted } = await approveAgenda(
        groups,
        group,
        bots,
        input.threadId,
        action.plan,
        {
          id: input.messageId,
          groupId: group.id,
          taskId: group.id,
          threadId: input.threadId,
          text: input.text,
          author: { kind: 'owner' },
          turns: [],
          createdAt: Date.now(),
          requestFingerprint: requestFingerprint()
        }
      )
      agendaPosts = posted
      groups.posted(receipt, group.revision)
      return receipt
    }
    const lead = group.replyMode.kind === 'bot' ? group.replyMode.botId : group.members[0].botId
    const audience = action
      ? [lead]
      : botGroupAudience(
          stripSentImagePromptMarkers(input.text, requestedImages.length),
          group,
          bots
        )
    if (requestedImages.length > 0 || hasAttachmentStoreReference(input.text)) {
      await groups.runtime.ensureStructuredAgentSessionHost().catch(() => undefined)
    }
    const images = await admitBotGroupMessageAttachments(
      {
        store: getAgentSessionAttachmentStore(),
        local: options.local === true,
        claim: getAgentSessionAttachmentClaimer(),
        memberSessionIds: group.members.map((member) => member.sessionId)
      },
      input.text,
      requestedImages
    )
    const { turns, contexts, history, completed } = await reserveGroupTurns(
      groups,
      group,
      input.threadId,
      bots,
      audience,
      undefined,
      action ? undefined : input.whenBusy,
      action?.kind === 'draft'
    )
    const remote = remoteAsksFor(
      group,
      audience,
      history,
      completed,
      { id: input.messageId, text: input.text, images },
      groups.store.get(group.id).name
    )
    const stored = groups.store.append(
      {
        ...(group.projectId && { taskId: group.id, requestFingerprint: requestFingerprint() }),
        ...(action && { agendaDraft: true as const }),
        id: input.messageId,
        groupId: group.id,
        ...(input.threadId ? { threadId: input.threadId } : {}),
        author: { kind: 'owner' },
        text: input.text,
        ...(images.length > 0 ? { images } : {}),
        createdAt: Date.now(),
        turns,
        ...(remote ? { remoteAsks: remote.asks } : {})
      },
      contexts
    )
    groups.store.setLatest(
      group.id,
      { authorName: null, text: botGroupMessageSummary(stored), at: stored.createdAt },
      { post: stored.sequence }
    )
    if (input.threadId) {
      nameBotGroupThreadFromPost(groups, input.threadId, stored)
    }
    groups.posted(stored, group.revision)
    remoteBodies = remote?.bodies ?? null
    return stored
  })
  // Marks its asks in flight before any reader can see the post.
  void deliverRemoteAsks(groups, message, remoteBodies)
  groups.changed(message.groupId, !!message.taskId)
  for (const post of agendaPosts) {
    groups.posted(post, groups.store.get(post.groupId).revision)
    for (const turn of post.turns) {
      void deliverTurn(groups, post, turn)
    }
  }
  for (const turn of message.turns) {
    void deliverTurn(groups, message, turn)
  }
  return message
}
