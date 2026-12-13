import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { readBotGroupsForOpen } from '@/lib/bot-group-list'
import { projectChatKey } from '@/lib/project-chat-selection'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { NeedsYouItem } from '../../../../shared/bots/needs-you-feed'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import type { ConversationInspectorPage } from './conversation-inspector-context'
import type { RoomNavigation } from './ConversationTabs'
import {
  answerNeedsYouClarification,
  confirmNeedsYouAgenda,
  readNeedsYouEvidenceBundle,
  useNeedsYouFeed
} from './use-needs-you-feed'

type PendingInspectorTarget = {
  hostId: string
  groupId: string
  page: ConversationInspectorPage
}

export function useNeedsYouActions({
  groups,
  currentRoom,
  navigation,
  onEnterRoom,
  onRefreshFeed
}: {
  groups: readonly BotGroup[]
  currentRoom: BotGroup | null | undefined
  navigation: RoomNavigation | null
  onEnterRoom: (projectKey: string) => void
  onRefreshFeed: () => void
}) {
  const t = useTranslate()
  const pendingInspectorRef = useRef<PendingInspectorTarget | null>(null)
  const currentHostId = currentRoom?.hostId
  const currentGroupId = currentRoom?.id

  useEffect(() => {
    const pending = pendingInspectorRef.current
    if (!pending || !navigation || !currentHostId || !currentGroupId) {
      return
    }
    if (pending.hostId === currentHostId && pending.groupId === currentGroupId) {
      pendingInspectorRef.current = null
      navigation.inspect(pending.page)
    }
  }, [currentGroupId, currentHostId, navigation])

  const jumpToRoom = useCallback(
    (item: NeedsYouItem) => {
      const hostId = normalizeExecutionHostId(item.hostId) ?? LOCAL_EXECUTION_HOST_ID
      const targetProjectKey = projectChatKey(hostId, item.projectId)
      onEnterRoom(targetProjectKey)
      const existing = groups.find((g) => g.id === item.groupId && g.hostId === hostId)
      if (existing) {
        void openBotGroup(existing, item.threadId ?? existing.id).catch((error: unknown) =>
          toast.error(botErrorText(error))
        )
        return
      }
      void readBotGroupsForOpen(hostId)
        .then((fresh) => {
          const found = fresh?.find((g) => g.id === item.groupId && g.hostId === hostId)
          if (!found) {
            return
          }
          return openBotGroup(found, item.threadId ?? found.id)
        })
        .catch((error: unknown) => toast.error(botErrorText(error)))
    },
    [groups, onEnterRoom]
  )

  const confirmAgenda = useCallback(
    async (item: NeedsYouItem) => {
      try {
        const confirmText = t(
          'agenda.confirmPost',
          'I confirm the assignments and acceptance criteria for {{title}}.',
          { title: item.title }
        )
        const handled = await confirmNeedsYouAgenda(item, groups, confirmText)
        if (!handled) {
          jumpToRoom(item)
          return
        }
        toast.success(t('needsYou.agendaConfirmedToast', 'Agenda confirmed and dispatched.'))
        onRefreshFeed()
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [groups, jumpToRoom, onRefreshFeed, t]
  )

  const answerClarification = useCallback(
    async (item: NeedsYouItem, response: string) => {
      try {
        const handled = await answerNeedsYouClarification(item, response, groups)
        if (!handled) {
          jumpToRoom(item)
          return
        }
        toast.success(t('needsYou.responseSentToast', 'Response sent to room.'))
        onRefreshFeed()
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [groups, jumpToRoom, onRefreshFeed, t]
  )

  const openEvidence = useCallback(
    async (item: NeedsYouItem) => {
      jumpToRoom(item)
      if (!item.bundleId) {
        return
      }
      try {
        const bundle = await readNeedsYouEvidenceBundle(item)
        if (!bundle) {
          return
        }
        const hostId = normalizeExecutionHostId(item.hostId) ?? LOCAL_EXECUTION_HOST_ID
        if (currentHostId === hostId && currentGroupId === item.groupId && navigation) {
          navigation.inspect({ kind: 'evidence', bundle })
        } else {
          pendingInspectorRef.current = {
            hostId,
            groupId: item.groupId,
            page: { kind: 'evidence', bundle }
          }
        }
      } catch (error) {
        toast.error(botErrorText(error))
      }
    },
    [currentGroupId, currentHostId, jumpToRoom, navigation]
  )

  return { jumpToRoom, confirmAgenda, answerClarification, openEvidence }
}

export function useNeedsYouInbox({
  enabled,
  hostIds,
  hostLabels,
  groups,
  currentRoom,
  navigation,
  onEnterRoom
}: {
  enabled: boolean
  hostIds: readonly ExecutionHostId[]
  hostLabels: ReadonlyMap<ExecutionHostId, string>
  groups: readonly BotGroup[]
  currentRoom: BotGroup | null | undefined
  navigation: RoomNavigation | null
  onEnterRoom: (projectKey: string) => void
}) {
  const feed = useNeedsYouFeed({ enabled, hostIds, hostLabels })
  const actions = useNeedsYouActions({
    groups,
    currentRoom,
    navigation,
    onEnterRoom,
    onRefreshFeed: feed.refresh
  })
  return { ...feed, ...actions }
}
