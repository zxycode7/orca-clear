// The group composer's structured transport: routes sends and attachment uploads to the room's host
// using a stable member session id, and falls back to text-only on older paired servers.
import { botErrorText } from './bot-presentation'
import { useRef, useState } from 'react'
import { reserveProjectChatSend } from './project-chat-pending-send'
import { useTranslate } from '@/i18n/use-translate'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY } from '../../../../shared/bot-runtime-capabilities'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { NativeChatStructuredComposerTransport } from '../native-chat/composer/submit/native-chat-structured-composer-transport'
import type { BotGroupSession } from './BotGroupSessionReader'
import { useBotHostLabel } from './use-bot-host-label'

const NO_OPTIONS: NativeChatStructuredComposerTransport['optionsSurface'] = {
  getSnapshot: () => [],
  subscribe: () => () => {},
  setOption: async () => ({ snapshot: [] }),
  invokeAction: async () => ({ snapshot: [] })
}

async function sendBotGroupPost({
  group,
  threadId,
  text,
  images,
  whenBusy,
  setSending,
  onSent,
  onError
}: {
  group: BotGroup
  threadId: string | undefined
  text: string
  images: readonly string[]
  whenBusy?: 'discuss'
  setSending: (sending: boolean) => void
  onSent: (message: BotGroupMessage) => void
  onError: (error: string | null) => void
}): Promise<boolean> {
  setSending(true)
  const request = group.projectId
    ? reserveProjectChatSend(group.hostId, threadId ?? group.id, text, images, whenBusy)
    : undefined
  try {
    const { message } = await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
      groupId: group.id,
      threadId,
      revision: group.revision,
      ...(whenBusy && { whenBusy }),
      messageId: request?.id ?? createBrowserUuid(),
      text,
      ...(images.length > 0 ? { images } : {})
    })
    request?.acknowledge()
    onSent(message)
    onError(null)
    return true
  } catch (error) {
    onError(botErrorText(error))
    return false
  } finally {
    setSending(false)
  }
}

export function useBotGroupComposerTransport({
  roomId,
  threadId,
  group,
  chosen,
  whenBusy,
  onSent,
  onError
}: {
  roomId: string
  threadId: string | undefined
  group: BotGroup | undefined
  chosen: BotGroupSession | undefined
  whenBusy?: 'discuss'
  onSent: (message: BotGroupMessage) => void
  onError: (error: string | null) => void
}): NativeChatStructuredComposerTransport {
  const t = useTranslate()
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const target = group ? botTarget(group) : null
  const runtimeEnvironmentId = target ? runtimeTargetEnvironmentId(target) : null
  const hostLabel = useBotHostLabel(group?.hostId ?? 'local')
  const remoteCapability = useStructuredAgentSessionHostCapabilityState(
    runtimeEnvironmentId !== null ? target : null,
    BOTS_GROUP_ATTACHMENTS_RUNTIME_CAPABILITY
  )
  // An unknown paired-host capability is treated as unsupported so older servers never see `images`.
  const hostTakesAttachments = runtimeEnvironmentId === null || remoteCapability === 'supported'
  const hostTooOldNotice = t(
    'bots.groups.attachmentsHostTooOld',
    '{{host}} needs an update to attach files in group chats.',
    { host: hostLabel ?? t('bots.items.comment.thisServer', 'This server') }
  )
  // Pick a stable member session so typing `@Bot` never changes the composer target mid-upload.
  const uploadSessionId = group?.members[0]?.sessionId ?? null
  const acceptsImages = Boolean(group && hostTakesAttachments && uploadSessionId)

  return {
    runtime: runtimeEnvironmentId ? 'remote' : 'local',
    sessionId: uploadSessionId ?? `bot-group:${roomId}`,
    runtimeEnvironmentId,
    ...(runtimeEnvironmentId !== null && !hostTakesAttachments
      ? { sessionPending: true, sessionPendingNotice: hostTooOldNotice }
      : {}),
    capturePresentation: chosen?.capturePresentation ?? (() => () => true),
    acceptsImages,
    worktreeId:
      group && (group.taskWorkspace?.workspaceId ?? folderWorkspaceKey(group.folderWorkspaceId)),
    optionsSurface: group?.projectId ? NO_OPTIONS : (chosen?.optionSurface ?? NO_OPTIONS),
    optionSnapshot: chosen?.optionSnapshot ?? [],
    sendOut: sending,
    send: async (text, attachments) => {
      if (!group || inFlight.current || group.archived) {
        return false
      }
      if (attachments.length > 0 && !hostTakesAttachments) {
        onError(hostTooOldNotice)
        return false
      }
      inFlight.current = true
      return sendBotGroupPost({
        group,
        threadId,
        text,
        whenBusy,
        images: attachments.map(({ path }) => path),
        setSending,
        onSent,
        onError
      }).finally(() => {
        inFlight.current = false
      })
    },
    dispatchCommand: async (text) =>
      text.startsWith('/')
        ? {
            handled: true,
            accepted: false,
            error: t(
              'bots.groups.useEachBotSNativeSessionForCommands',
              'Use each bot’s native session for commands.'
            )
          }
        : { handled: false, accepted: false, error: null },
    onError
  }
}
