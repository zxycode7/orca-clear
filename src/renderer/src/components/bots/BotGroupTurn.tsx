import { AgendaMessageCard } from '@/components/messenger/ConversationActions'
import type { RoomAgenda } from '../../../../shared/bots/project-agenda'
import { ConversationAuthor } from '@/components/messenger/ConversationAuthor'
import { ProjectChatTurnWorkers } from './ProjectChatTurnWorkers'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { useTranslate } from '@/i18n/use-translate'
import { memo, useCallback, useMemo, useState } from 'react'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import { Reply, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NativeChatWorkingStatus } from '../native-chat/conversation/turns/NativeChatWorkingStatus'
import type { NativeChatTranscriptRowContext } from '../native-chat/messages/rows/NativeChatTranscriptRow'
import { NativeChatTranscriptRowStack } from '../native-chat/viewport/virtualization/NativeChatTranscriptItems'
import { desktopStructuredTranscript } from '../native-chat/conversation/projection/structured-agent-session-message-projection'
import { buildNativeChatTranscriptSlots } from '../native-chat/conversation/slots/native-chat-transcript-slots'
import { useNativeChatSubagentScope } from '../native-chat/subagents/use-native-chat-subagent-scope'
import {
  closeNativeChatSubagentOnEscape,
  noteNativeChatSubagentParent,
  openNativeChatSubagent,
  useNativeChatOpenSubagent,
  type NativeChatSubagentView
} from '../native-chat/subagents/native-chat-open-subagent'
import { useBotAvatarLook } from './bot-avatar-image'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import {
  type BotGroupTurn as Turn,
  withBotGroupTurnAnswer
} from '../../../../shared/bots/bot-group'
import type { BotGroupSession } from './BotGroupSessionReader'
import type { NativeChatTurnStatus } from '../../../../shared/native-chat/transcript/turns/native-chat-turn-status'

import { BotGroupTranscriptOwner, type useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import {
  useNativeChatExplicitFileOpener,
  useNativeChatFileLinkClick
} from '../native-chat/links/actions/use-native-chat-file-link-click'
import { useRecheckNativeChatFileLinksWhenSettled } from '../native-chat/links/actions/use-native-chat-file-link-existence'
import { NativeChatLinkProviders } from '../native-chat/links/actions/NativeChatLinkProviders'
import { NativeChatBotAnswerContext } from '../native-chat/messages/rows/native-chat-bot-answer-context'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { routeNativeChatHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import { botGroupTurnFileOwner, type BotGroupRoomLinks } from './use-bot-group-room-links'
import { type BotGroupTranscriptRows, useBotGroupTranscriptRows } from './bot-group-transcript-rows'
import { botCodedText } from '../../../../shared/bots/bot-failure-copy'
import {
  nativeChatTurnDiffs,
  type NativeChatDiffReveal
} from '../../../../shared/native-chat/tools/native-chat-turn-diffs'
const noItems: never[] = []
export const BotGroupTurn = memo(function BotGroupTurn({
  hostId,
  agenda,
  conversation = false,
  queuedForWorkspace = false,
  turn,
  session,
  onStop,
  onReply,
  scrollMessageToTop,
  files,
  roomLinks,
  roomRows,
  tabId,
  isVisible
}: {
  /** The group's host, which runs its members. */
  hostId: ExecutionHostId
  agenda?: RoomAgenda
  conversation?: boolean
  queuedForWorkspace?: boolean
  turn: Turn
  files: ReturnType<typeof useBotGroupFileContexts> extends Map<string, infer Context>
    ? Context | null
    : never
  roomLinks: BotGroupRoomLinks
  roomRows: BotGroupTranscriptRows
  tabId: string
  isVisible: boolean
  session?: BotGroupSession
  onStop: (botId: string) => void
  onReply: (botId: string) => void
  scrollMessageToTop: (element: HTMLElement) => void
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const [expanded, setExpanded] = useState(false)
  const bot = useMemo(
    () => ({
      hostId,
      id: turn.botId,
      name: turn.botName,
      avatar: turn.avatar,
      avatarColor: turn.avatarColor,
      avatarOutfit: turn.avatarOutfit
    }),
    [hostId, turn.botId, turn.botName, turn.avatar, turn.avatarColor, turn.avatarOutfit]
  )
  const { src, outfit } = useBotAvatarLook(bot)
  const submissions = session?.submissions ?? noItems
  const readTurn = session?.groupTurnItems
  const items = useMemo(
    () => turn.frozenItems ?? readTurn?.(turn.operationId, turn.workerDispatchIds) ?? noItems,
    [turn.frozenItems, turn.operationId, turn.workerDispatchIds, readTurn]
  )
  const canonical = items.find((item) => item.body.kind === 'turn')
  const lifecycle = canonical?.body.kind === 'turn' ? canonical.body : null
  const submission = submissions.find(
    (item) => item.clientMessageId === turn.operationId || item.queuedMessageId === turn.operationId
  )
  const queued = session?.queuedMessages.holds(turn.operationId)
  const working = !turn.revoked && lifecycle?.state === 'running'
  const rejection =
    (turn.error === undefined ? null : botCodedText(turn.error, turn.failure, t)) ??
    (submission?.dispatchState === 'rejected' ? submission.reason : null)
  const status = useMemo<NativeChatTurnStatus>(
    () => ({
      thinking: false,
      startedAt: lifecycle?.startedAt ?? null,
      workedSeconds:
        lifecycle && lifecycle.state !== 'running'
          ? (lifecycle.durationMs ??
              (lifecycle.completedAt !== undefined && lifecycle.startedAt !== undefined
                ? lifecycle.completedAt - lifecycle.startedAt
                : 0)) / 1000
          : null,
      verdict: lifecycle?.outcome
    }),
    [lifecycle]
  )
  const projection = useMemo(() => desktopStructuredTranscript.transcript(items), [items])
  const project = useMemo(() => createNativeChatMessageListProjection(), [])
  const projected = useMemo(
    () => project(projection.messages, { items, submissions }),
    [project, projection.messages, items, submissions]
  )
  const messages = useMemo(
    () =>
      withBotGroupTurnAnswer(
        projected.conversation.filter((message) => message.role !== 'user'),
        { operationId: turn.operationId, answer: turn.answer }
      ),
    [projected.conversation, turn.operationId, turn.answer]
  )
  useBotGroupTranscriptRows(roomRows, turn.operationId, messages)
  // Each room turn opens its subagents in place, as a chat pane does, keyed to this turn.
  const subagentKey = `bot-group-turn:${turn.operationId}`
  const openId = useNativeChatOpenSubagent(subagentKey)?.agentId ?? null
  const subagentView = useMemo<NativeChatSubagentView>(
    () => ({
      agentId: openId,
      open: (agentId) => openNativeChatSubagent(subagentKey, agentId),
      noteParent: (parentId) =>
        openId === null ? undefined : noteNativeChatSubagentParent(subagentKey, openId, parentId)
    }),
    [openId, subagentKey]
  )
  const scope = useNativeChatSubagentScope({
    view: subagentView,
    conversation: messages,
    subagentRows: projected.subagentRows,
    roster: session?.subagentRoster,
    journalItems: items,
    journalSubmissions: submissions,
    latestTurn: undefined,
    isWorking: working
  })
  const subagentOpen = scope.agentId !== null
  const scopeMessages = scope.messages
  const subagentHeads = scope.heads
  const expandedKeys = useMemo(
    () => (expanded ? new Set([turn.operationId]) : new Set<string>()),
    [expanded, turn.operationId]
  )
  const [revealedDiff, setRevealedDiff] = useState<NativeChatDiffReveal | null>(null)
  const turnKeys = useMemo(
    () => scopeMessages.map(() => (subagentOpen ? undefined : turn.operationId)),
    [scopeMessages, subagentOpen, turn.operationId]
  )
  const diffs = useMemo(
    () =>
      turn.profileVersion !== undefined && !working && !subagentOpen
        ? nativeChatTurnDiffs(scopeMessages, turnKeys)
        : new Map(),
    [turn.profileVersion, working, subagentOpen, scopeMessages, turnKeys]
  )
  const slots = useMemo(
    () =>
      buildNativeChatTranscriptSlots({
        messages: scopeMessages,
        // A subagent's own rows sit in no turn of the room's.
        turnKeys,
        liveTurnKey: working && !subagentOpen ? turn.operationId : undefined,
        receipts: projection.receipts,
        turnStatuses: {
          active: working && !subagentOpen ? status : null,
          completedByTurn: working || subagentOpen ? {} : { [turn.operationId]: status }
        },
        expandedTurnKeys: expandedKeys,
        turnDiffs: diffs,
        isWorking: scope.working,
        lifecycleWorking: scope.working,
        subagentHeads,
        botAnswers: true
      }),
    [
      scopeMessages,
      turnKeys,
      diffs,
      subagentOpen,
      turn.operationId,
      working,
      projection.receipts,
      status,
      expandedKeys,
      scope.working,
      subagentHeads
    ]
  )
  // The turn's own header line draws its status; its rows must not draw it again.
  const rows = useMemo(
    () => slots.map((slot) => (slot.kind === 'message' ? { ...slot, status: undefined } : slot)),
    [slots]
  )
  useRecheckNativeChatFileLinksWhenSettled(files?.existence ?? null, working)
  const openFileLink = useNativeChatFileLinkClick(
    files?.fileLinkContext ?? null,
    roomLinks.request,
    roomLinks.rootRef
  )
  const openFile = useNativeChatExplicitFileOpener(files?.fileLinkContext ?? null)
  // File links use the turn's working directory. Web links open from the room's tab.
  const onLinkClick = useCallback<CommentMarkdownLinkClickHandler>(
    (event, href) =>
      (routeNativeChatHref(href).kind === 'file' ? openFileLink : roomLinks.onLinkClick)?.(
        event,
        href
      ),
    [openFileLink, roomLinks.onLinkClick]
  )
  const context: NativeChatTranscriptRowContext = {
    runtimeContext: files?.runtimeContext,
    expandSignal: false,
    revealedDiff,
    taskListPredecessors: new Map(),
    expandedTurnIds: expandedKeys,
    onToggleExpandedTurn: () => setExpanded(!expanded),
    onOpenSubagent: scope.open,
    onScrollMessageToTop: scrollMessageToTop,
    readerAtEnd: () => true,
    onRevealDiff: (target) => {
      setExpanded(true)
      setRevealedDiff((previous) => ({ ...target, requestId: (previous?.requestId ?? 0) + 1 }))
    },
    actionablePromptIds: session?.hostWork?.actionablePromptIds
  }
  const waiting = !lifecycle && !rejection && turn.replyAt === undefined
  const membershipEnded = turn.revoked && lifecycle?.state !== 'completed'
  const unverified = turn.failure?.code === 'groupRunUnverified'
  const pendingLabel = membershipEnded
    ? t('bots.groups.memberRemoved', 'Member removed')
    : unverified
      ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
      : waiting
        ? queuedForWorkspace
          ? t('messenger.waitingWorkspace', 'Queued for workspace')
          : queued
            ? t('components.native-chat.queuedMessages.queued', 'Queued')
            : submission?.dispatchState === 'unknown'
              ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
              : submission?.handoverRecorded && !submission.handedOverAt
                ? t('components.native-chat.queuedMessages.queued', 'Queued')
                : t('bots.groups.starting', 'Starting…')
        : rejection
          ? t('bots.groups.notStarted', 'Not started')
          : undefined
  return (
    <BotGroupTranscriptOwner
      context={files}
      sessionId={turn.sessionId}
      tabId={tabId}
      isVisible={isVisible}
    >
      {/* File links open on the member's host; room links go to the room. */}
      <NativeChatLinkProviders links={{ onLinkClick, openFile }}>
        <section
          data-group-turn={turn.operationId}
          data-group-bot={turn.botId}
          data-group-files={botGroupTurnFileOwner(turn)}
          data-messenger-turn={conversation || undefined}
          className={conversation ? 'group/message space-y-1' : 'space-y-4'}
          onKeyDown={(event) => closeNativeChatSubagentOnEscape(event, subagentKey)}
        >
          {conversation && (!status.verdict || status.verdict === 'success') ? (
            <ConversationAuthor
              bot={bot}
              at={turn.replyAt ?? lifecycle?.startedAt}
              working={working}
              expanded={expanded}
              status={
                working
                  ? turn.discussion
                    ? t('messenger.typing', 'Typing…')
                    : t('messenger.running', 'Running')
                  : turn.reply || turn.answer
                    ? undefined
                    : pendingLabel
              }
              onDetails={lifecycle ? () => setExpanded(!expanded) : undefined}
              onReply={() => onReply(turn.botId)}
              onStop={
                !turn.revoked && (unverified || (!rejection && (working || waiting)))
                  ? () => onStop(turn.botId)
                  : undefined
              }
            />
          ) : (
            <NativeChatWorkingStatus
              bot={{ name: turn.botName, src, outfit, fallback: botFallback(bot), showName: true }}
              {...status}
              pendingLabel={pendingLabel}
              workedSeconds={membershipEnded || waiting || rejection ? 0 : status.workedSeconds}
              expanded={expanded}
              onToggleExpanded={lifecycle ? () => setExpanded(!expanded) : undefined}
              actions={
                <>
                  {!turn.revoked && (unverified || (!rejection && (working || waiting))) ? (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t('bots.groups.stopValue', 'Stop {{value0}}', {
                        value0: turn.botName
                      })}
                      onClick={() => onStop(turn.botId)}
                    >
                      <Square className="size-3" />
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t('bots.groups.replyToValue', 'Reply to {{value0}}', {
                      value0: turn.botName
                    })}
                    onClick={() => onReply(turn.botId)}
                  >
                    <Reply className="size-3.5" />
                  </Button>
                </>
              }
            />
          )}
          {rejection ? (
            <p role="alert" className="text-sm text-chat-warning [overflow-wrap:anywhere]">
              {rejection}
            </p>
          ) : null}
          {turn.memberSessionId && turn.workerDispatchIds?.length ? (
            <ProjectChatTurnWorkers turn={turn} hostId={hostId} visible={isVisible} />
          ) : null}
          {scope.bar}
          {scope.lead}
          <div
            className={
              conversation && rows.some((row) => row.kind === 'message' && row.drawsMessage)
                ? 'ml-11 w-fit max-w-[min(calc(100%-2.75rem),var(--chat-content-max-width))] rounded-xl rounded-tl-sm bg-muted/70 px-3.5 py-2 text-chat-foreground'
                : undefined
            }
          >
            <NativeChatBotAnswerContext value>
              {agenda && !expanded ? (
                <AgendaMessageCard entry={agenda} />
              ) : (
                <NativeChatTranscriptRowStack slots={rows} context={context} />
              )}
            </NativeChatBotAnswerContext>
          </div>
        </section>
      </NativeChatLinkProviders>
    </BotGroupTranscriptOwner>
  )
})
