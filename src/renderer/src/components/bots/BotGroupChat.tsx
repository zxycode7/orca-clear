import { currentRoomAgenda } from '../../../../shared/bots/project-agenda'
import { RoomAgendaBanner, RoomToolActions } from '@/components/messenger/ConversationActions'
import { ConversationLibrary } from '@/components/messenger/ConversationLibrary'
import { RoomNavigationContext } from '@/components/messenger/ConversationTabs'
import { ConversationInspector } from '@/components/messenger/ConversationInspector'
import { ConversationInspectorContext } from '@/components/messenger/conversation-inspector-context'
import { NativeChatAnswerFoldLines } from '../native-chat/messages/rows/native-chat-bot-answer-context'
import { chatRoomDraftKey, useFoldChatReplies } from '@/lib/project-chat-selection'
import { ProjectChatAccessNotice } from './ProjectChatAccessNotice'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botTarget } from '@/lib/bot-hosts'
import { botGroupReplyDraft } from '../../../../shared/bots/bot-group-mentions'
import { BotGroupTranscriptOwner, useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { stopBotGroupWork } from '@/lib/bot-group-rpc'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botGroupRoomLabel } from '@/lib/bot-group-room-label'
import { useBotGroupTranscript } from './use-bot-group-transcript'
import { useBotGroupRoomRead } from './use-bot-group-room-read'
import {
  botGroupRoom,
  findBotGroupRoom,
  type BotGroupMessage,
  type BotGroupTurn as Turn
} from '../../../../shared/bots/bot-group'
import { NativeChatComposer } from '../native-chat/composer/NativeChatComposer'
import { NativeChatPaneFileDropSurface } from '../native-chat/attachments/intake/NativeChatPaneFileDropSurface'
import { useBotGroupComposerRoom } from './use-bot-group-composer-room'
import { useBotGroupComposerTransport } from './use-bot-group-composer-transport'
import { useBotTranscriptFollow } from './use-bot-transcript-follow'
import { NativeChatMentionNamesContext } from '../native-chat/native-chat-markdown-mentions'
import { botGroupRoomTimeline } from '../../../../shared/bots/bot-group-room-order'
import { BotGroupTimeline, roomTimelineItemCount, isPublicAgendaRow } from './BotGroupTimeline'
import { NativeChatTranscriptColumn } from '../native-chat/NativeChatTranscriptColumn'
import { NativeChatTranscriptViewport } from '../native-chat/NativeChatTranscriptViewport'
import { useNativeChatSurface } from '../native-chat/use-native-chat-surface'
import { NativeChatSurface, NativeChatSurfaceFindBar } from '../native-chat/NativeChatSurface'
import {
  botGroupTurnFileOwner,
  useProjectChatMessageLink,
  useBotGroupLinkContextFor,
  type BotGroupRoomLinks
} from './use-bot-group-room-links'
import { BotGroupSessionReader, useBotGroupSessions } from './BotGroupSessionReader'
import { BotGroupTurn } from './BotGroupTurn'
import {
  botGroupOwnerRows,
  BotGroupTranscriptRows,
  useBotGroupTranscriptRows
} from './bot-group-transcript-rows'
import { botGroupSessionReaders } from '../../../../shared/bots/project-chat-readers'
import { ProjectChatHistory } from './ProjectChatHistory'
import { ProjectChatHeader } from './ProjectChatHeader'
import { BotGroupApprovalDock } from './BotGroupApprovalDock'
import {
  readNativeChatDraftCache,
  writeNativeChatDraftCache
} from '../native-chat/drafts/native-chat-draft-views'
import type { NativeChatComposerHandle } from '../native-chat/composer/native-chat-composer-types'

const EMPTY_MESSAGES: BotGroupMessage[] = []

export function BotGroupChat({
  roomId,
  messenger = false,
  companion = false,
  hostId,
  tabId,
  isVisible,
  isFocusedGroup
}: {
  /** The room tab's entity: the group's id, or one of its threads'. */
  roomId: string
  companion?: boolean
  messenger?: boolean
  hostId?: string
  tabId: string
  isVisible: boolean
  isFocusedGroup: boolean
}): React.JSX.Element {
  const groups = useBotGroups()
  const navigation = useContext(RoomNavigationContext)
  const inspector = navigation?.panel
  const library = !companion && messenger && inspector?.kind === 'library'
  const setInspector = navigation?.inspect
  const fold = useFoldChatReplies()
  const [queueWrites, setQueueWrites] = useState(false)
  const place = findBotGroupRoom(groups, roomId, hostId)
  const draftKey = chatRoomDraftKey(roomId, hostId ?? place?.group.hostId)
  const placeGroup = place?.group
  const threadId = place?.threadId
  // Thread rooms derive a `{ ...group, members }` view; memoize so `readers` stays stable while transcript data is loading.
  const found = useMemo(
    () => (placeGroup ? botGroupRoom(placeGroup, threadId) : undefined),
    [placeGroup, threadId]
  )
  const roomName = placeGroup ? botGroupRoomLabel(placeGroup, threadId) : undefined
  useEffect(() => {
    if (roomName) {
      useAppStore.getState().setTabLabel(tabId, roomName)
    }
  }, [tabId, roomName])
  const bots = useBots()

  const [sendError, setSendError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { sessions, report } = useBotGroupSessions()
  const { data, apply, loadEarlier } = useBotGroupTranscript(
    place?.group,
    threadId,
    isVisible,
    setError
  )
  const group = data?.group ?? found
  const offline = useBotHostOffline(group?.hostId ?? 'local')
  useBotGroupRoomRead(group?.folderWorkspaceId, isVisible && !library)
  const loaded = data?.messages ?? EMPTY_MESSAGES
  const timeline = useMemo(
    () => botGroupRoomTimeline(loaded, data?.replies),
    [loaded, data?.replies]
  )
  const displayedTimeline =
    messenger && data?.agendas ? timeline.filter(isPublicAgendaRow) : timeline
  const fileContexts = useBotGroupFileContexts(bots, group, tabId, timeline)
  const roomContext = (group && fileContexts.get(group.id)) ?? null
  const readers = useMemo(
    () =>
      botGroupSessionReaders(
        group,
        bots.filter((bot) => bot.hostId === group?.hostId),
        timeline,
        data?.activeSessions
      ),
    [group, bots, timeline, data?.activeSessions]
  )
  const { room, mentionNames, recipientId } = useBotGroupComposerRoom(
    draftKey,
    group,
    bots,
    (group) => apply({ kind: 'group', group: botGroupRoom(group, threadId) }),
    data?.projectRuns !== undefined ? queueWrites : undefined,
    setQueueWrites
  )
  const chosenId = group?.members.find((member) => member.botId === recipientId)?.sessionId
  const chosen = !group?.projectId && chosenId ? sessions.get(chosenId) : undefined
  const composerRef = useRef<NativeChatComposerHandle>(null)
  const working =
    Boolean(data?.activeWorkerCount) ||
    readers.some((reader) => reader.canAct && sessions.get(reader.sessionId)?.isWorking)
  const [rows] = useState(() => new BotGroupTranscriptRows())
  const ownerRows = useMemo(() => botGroupOwnerRows(loaded), [loaded])
  const ownerRowList = useMemo(() => [...ownerRows.values()], [ownerRows])
  useBotGroupTranscriptRows(rows, 'room', ownerRowList)
  const {
    jumpToLatest,
    scrollMessageToTop,
    transcriptRef,
    contentRef,
    scrollRef,
    scrollerProps,
    toolRunScroll,
    forwardedGesture,
    showJump
  } = useBotTranscriptFollow({
    followContentResizeOnly: Boolean(group?.projectId),
    messageCopyText: rows.messageCopyText,
    itemCount: roomTimelineItemCount(displayedTimeline),
    isWorking: working,
    isVisible
  })
  const roomLinkContext = roomContext?.fileLinkContext ?? null
  const linkContextFor = useBotGroupLinkContextFor(fileContexts, roomLinkContext)
  const surface = useNativeChatSurface({
    tabId,
    sessionId: `bot-group:${roomId}`,
    isVisible,
    isFocusedGroup,
    composerRef,
    transcriptRef: transcriptRef,
    fileLinkContext: roomLinkContext,
    composerReady: Boolean(group),
    conversationShown: timeline.length > 0,
    menu: {
      showTerminalPaneActions: false,
      fileLinkContext: linkContextFor
    },
    sessionHistory: 'workspace'
  })
  const { reference, setReference, onLinkClick } = useProjectChatMessageLink(
    group,
    surface.onLinkClick
  )
  const roomLinks = useMemo<BotGroupRoomLinks>(
    () => ({ onLinkClick, request: surface.requestLinkActions, rootRef: surface.rootRef }),
    [onLinkClick, surface.requestLinkActions, surface.rootRef]
  )
  const stop = useCallback(
    (botId?: string) => {
      if (!group) {
        return
      }
      stopBotGroupWork(group, threadId, botId)
    },
    [group, threadId]
  )
  const reply = useCallback(
    (botId: string) => {
      if (!group) {
        return
      }
      const scope = draftKey
      writeNativeChatDraftCache(
        scope,
        botGroupReplyDraft(botId, readNativeChatDraftCache(scope), group, bots)
      )
      composerRef.current?.focus()
    },
    [draftKey, group, bots]
  )

  const onSent = useCallback(
    (message: BotGroupMessage) => {
      apply({ kind: 'sent', message })
      jumpToLatest()
    },
    [apply, jumpToLatest]
  )
  const transport = useBotGroupComposerTransport({
    roomId,
    threadId,
    group,
    chosen,
    whenBusy:
      data?.projectRuns && group?.conversationKind === 'task' && !queueWrites
        ? 'discuss'
        : undefined,
    onSent,
    onError: setSendError
  })
  const renderTurn = (turn: Turn) => (
    <BotGroupTurn
      key={turn.operationId}
      hostId={data!.group.hostId}
      conversation={Boolean(group?.projectId)}
      turn={turn}
      agenda={
        messenger ? data?.agendas?.find((a) => a.operationId === turn.operationId) : undefined
      }
      queuedForWorkspace={data?.projectRuns?.some(
        (run) => run.operationId === turn.operationId && run.state === 'pending'
      )}
      tabId={tabId}
      isVisible={isVisible}
      files={fileContexts.get(botGroupTurnFileOwner(turn, group?.id)) ?? null}
      roomLinks={roomLinks}
      roomRows={rows}
      session={sessions.get(turn.sessionId)}
      onStop={stop}
      onReply={reply}
      scrollMessageToTop={scrollMessageToTop}
    />
  )
  const notice = sendError ?? error
  return (
    <NativeChatPaneFileDropSurface className="@container/room relative flex h-full min-h-0 min-w-0 w-full">
      <ConversationInspectorContext value={messenger ? (setInspector ?? null) : null}>
        <NativeChatAnswerFoldLines value={messenger && fold ? 8 : undefined}>
          <NativeChatSurface
            className="min-w-0 flex-1"
            surface={{ ...surface, onLinkClick }}
            working={working}
            data-bot-group={group?.id}
          >
            {group?.projectId && reference && (
              <ProjectChatHistory
                key={reference}
                group={group}
                threadId={threadId}
                initialMessageId={reference}
                onClose={() => setReference(null)}
              />
            )}
            {group?.projectId && !companion && (
              <ProjectChatHeader
                key={group.id}
                group={group}
                offline={offline}
                hasAgenda={group.conversationKind === 'task' && !!data?.agendas}
                runCount={data?.projectRuns?.length}
                threadId={threadId}
                onStop={
                  messenger && (working || data?.projectRuns?.length) ? () => stop() : undefined
                }
                onChange={(next) => apply({ kind: 'group', group: next })}
              />
            )}
            {!companion && !library && (
              <RoomAgendaBanner entry={currentRoomAgenda(data?.agendas)} />
            )}
            {group
              ? readers.map((turn) => (
                  <BotGroupSessionReader
                    key={turn.sessionId}
                    target={botTarget(group)}
                    turn={turn}
                    visible={isVisible}
                    report={report}
                  />
                ))
              : null}
            {library && group && (
              <ConversationLibrary
                group={group}
                threadId={threadId}
                onRead={setReference}
                links={roomLinks}
                tabId={tabId}
              />
            )}
            <div className={library ? 'hidden' : 'flex min-h-0 flex-1 flex-col'} inert={library}>
              <NativeChatMentionNamesContext.Provider value={mentionNames}>
                <NativeChatTranscriptViewport
                  scrollRef={scrollRef}
                  scrollerProps={scrollerProps}
                  toolRunScroll={toolRunScroll}
                  forwardedGesture={forwardedGesture}
                  showJump={showJump}
                  onJump={jumpToLatest}
                  overlays={<NativeChatSurfaceFindBar surface={surface} isVisible={isVisible} />}
                >
                  <BotGroupTranscriptOwner
                    context={roomContext}
                    sessionId={null}
                    tabId={tabId}
                    isVisible={isVisible}
                  >
                    <NativeChatTranscriptColumn
                      ref={contentRef}
                      className={
                        group?.projectId
                          ? 'gap-4 overflow-x-clip py-4'
                          : 'space-y-6 overflow-x-clip py-6'
                      }
                    >
                      <BotGroupTimeline
                        group={group}
                        timeline={displayedTimeline}
                        ownerRows={ownerRows}
                        loading={!data}
                        hasEarlier={data?.hasEarlier}
                        loadEarlier={loadEarlier}
                        renderTurn={renderTurn}
                        runtimeContext={roomContext?.runtimeContext ?? null}
                        onScrollMessageToTop={scrollMessageToTop}
                      />
                    </NativeChatTranscriptColumn>
                  </BotGroupTranscriptOwner>
                </NativeChatTranscriptViewport>
              </NativeChatMentionNamesContext.Provider>
              {navigation && !companion && !group?.archived && (
                <RoomToolActions offline={offline} />
              )}
              {group ? (
                <BotGroupApprovalDock group={group} readers={readers} sessions={sessions} />
              ) : null}
              {group && (!group.projectId || group.archived) ? (
                <ProjectChatAccessNotice group={group} />
              ) : (
                <NativeChatComposer
                  ref={composerRef}
                  terminalTabId={tabId}
                  paneKey={`bot-group:${roomId}`}
                  draftScopeKey={draftKey}
                  targetPtyId={null}
                  agent={readers.find((reader) => reader.sessionId === chosenId)?.agent ?? 'claude'}
                  structuredTransport={transport}
                  room={room}
                  isWorking={messenger ? false : working}
                  canSend={Boolean(group) && !offline}
                  onStop={() => stop()}
                  notices={notice ? [{ key: 'bot-group-error', kind: 'error', text: notice }] : []}
                />
              )}
            </div>
          </NativeChatSurface>
        </NativeChatAnswerFoldLines>
        {messenger && !companion && inspector && inspector.kind !== 'library' && data && (
          <ConversationInspector
            key={inspector.kind}
            threadId={threadId}
            onRead={setReference}
            page={inspector}
            data={data}
            sessions={sessions}
            onClose={() => setInspector?.(null)}
          />
        )}
      </ConversationInspectorContext>
    </NativeChatPaneFileDropSurface>
  )
}
