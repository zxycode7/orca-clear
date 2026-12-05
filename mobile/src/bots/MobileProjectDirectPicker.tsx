import { supportsProjectChats } from './project-chat-host-compatibility'
import { useRef, useState } from 'react'
import { Alert } from 'react-native'
import { useRouteHandoff } from '../navigation/route-handoff'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { createNonSecureContextUuid } from '../../../src/shared/identifiers/non-secure-context-uuid'
import { groupCreate, groupList } from './bot-group-operations'
import { botGroupRouteHref } from './bot-group-room-host'
import { appendMobileProjectChatDraft } from './use-mobile-bot-group-draft'
import { MobileChatProjectPicker } from './MobileChatProjectPicker'
import {
  readProjectDirectRequest,
  requestProjectDirectChat,
  type ProjectDirectRequest
} from './project-direct-request'

async function openDirectRoom(
  request: ProjectDirectRequest,
  projectId: string,
  mutationId: string
) {
  const { client, bot } = request
  if (request.resume) {
    const { groups } = groupList.interpret(await groupList.request(client))
    const existing = groups
      .filter(
        (g) =>
          g.projectId === projectId &&
          !g.archived &&
          g.conversationKind === 'direct' &&
          g.members.length === 1 &&
          g.members[0].botId === bot.id
      )
      .toSorted((a, b) => (b.latest?.at ?? b.createdAt) - (a.latest?.at ?? a.createdAt))[0]
    if (existing) {
      return existing
    }
  }
  return groupCreate.interpret(
    await groupCreate.request(client, {
      name: bot.name,
      botIds: [bot.id],
      conversationKind: 'direct',
      ...(request.resume && !request.agent && { reuseDirect: true }),
      projectId,
      projectHostId: 'local',
      clientMutationId: mutationId,
      replyMode: { kind: 'bot', botId: bot.id },
      ...(request.agent && { memberProfiles: [{ botId: bot.id, agent: request.agent }] })
    })
  ).group
}

export default function MobileProjectDirectPicker({ request }: { request: ProjectDirectRequest }) {
  const router = useRouteHandoff()
  const t = useMobileTranslation()
  const busy = useRef(false)
  const [pendingProject, setPendingProject] = useState<string | null>(null)
  const mutation = useRef<{ project: string; id: string } | null>(null)
  const choose = async (projectId: string) => {
    if (busy.current) {
      return
    }
    busy.current = true
    setPendingProject(projectId)
    if (mutation.current?.project !== projectId) {
      mutation.current = { project: projectId, id: createNonSecureContextUuid() }
    }
    const id = mutation.current.id
    await supportsProjectChats(request.client)
      .then((supported) => {
        if (!supported) {
          throw new Error(
            t('messenger.hostUpdate', 'Update this host to start project conversations.')
          )
        }
        return openDirectRoom(request, projectId, id)
      })
      .then(async (group) => {
        if (readProjectDirectRequest() !== request) {
          return
        }
        if (request.draft) {
          await appendMobileProjectChatDraft(
            request.pairedHostId,
            group.id,
            request.executionHost,
            request.draft
          )
        }
        if (readProjectDirectRequest() !== request) {
          return
        }
        requestProjectDirectChat(null)
        router.push(botGroupRouteHref(request.pairedHostId, group.id, request.executionHost))
      })
      .catch((cause: unknown) => {
        if (readProjectDirectRequest() === request) {
          Alert.alert(
            t('bots.chatStartFailed', 'Couldn’t start the chat'),
            cause instanceof Error ? cause.message : String(cause)
          )
        }
      })
      .finally(() => {
        busy.current = false
        setPendingProject(null)
      })
  }
  return (
    <MobileChatProjectPicker
      client={request.client}
      pendingProject={pendingProject}
      contactName={request.bot.name}
      onChoose={(id) => void choose(id)}
      onClose={() => requestProjectDirectChat(null)}
    />
  )
}
