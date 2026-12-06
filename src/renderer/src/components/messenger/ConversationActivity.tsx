import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import { ProjectChatTurnWorkers } from '@/components/bots/ProjectChatTurnWorkers'
import { ConversationFinishedWork } from './ConversationFinishedWork'
import { ChevronRight, CircleCheck, GitPullRequest, UserRound, Activity } from 'lucide-react'
import { ProjectChatDeliveryCommit } from '@/components/bots/ProjectChatDeliveryCommit'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useEffect, useMemo, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { ProjectChatHistoryPage } from '../../../../shared/bots/project-chat-history'
import { Button } from '@/components/ui/button'
import { useBots } from '@/lib/bot-catalog'
import { BotAvatar } from '@/components/bots/BotAvatar'
import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import { useTranslate } from '@/i18n/use-translate'
import { NativeChatContextUsageRing } from '@/components/native-chat/usage/NativeChatContextUsageRing'
import { summarizeContextUsage } from '../../../../shared/native-chat/native-chat-context-usage-summary'
import { selectStructuredAgentContextUsage } from '../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import {
  botGroupRoomTimeline,
  botGroupRoomRowTurns
} from '../../../../shared/bots/bot-group-room-order'
import { isReadOnlyProjectChatSession } from '../../../../shared/bots/project-chat-session-id'

export function ConversationActivity({
  data,
  sessions,
  threadId,
  onRead
}: {
  data: BotGroupTranscript
  threadId?: string
  onRead: (id: string) => void
  sessions: ReadonlyMap<string, BotGroupSession>
}) {
  const t = useTranslate()
  const { group, projectRuns: runs } = data
  const bots = useBots()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [head, setHead] = useState<ProjectChatHistoryPage['entries'][number]>()
  const latestPost = data.messages.at(-1)?.id
  const latestReply = data.messages.at(-1)?.turns.at(-1)?.replyAt
  useEffect(() => {
    if (!detailsOpen) {
      return
    }
    let current = true
    void callBotRpc<ProjectChatHistoryPage>({ hostId: group.hostId }, 'bots.groups.history', {
      groupId: group.id,
      threadId
    }).then(
      (page) => {
        if (current) {
          setHead(page.entries[0])
        }
      },
      () => {
        if (current) {
          setHead(undefined)
        }
      }
    )
    return () => {
      current = false
    }
  }, [
    group.hostId,
    group.id,
    threadId,
    latestPost,
    latestReply,
    data.replyCursor,
    runs?.length,
    detailsOpen
  ])
  const turns = useMemo(
    () =>
      botGroupRoomTimeline(data.messages, data.replies).flatMap(botGroupRoomRowTurns).toReversed(),
    [data.messages, data.replies]
  )
  const active = new Set(runs?.map((run) => run.operationId))
  const settled = turns
    .filter(
      (turn) =>
        !active.has(turn.operationId) &&
        (turn.replyAt !== undefined || turn.error || turn.revoked || turn.frozenItems)
    )
    .slice(0, 8)
  const activeWorkers = new Set(data.activeWorkerIds)
  const workers = turns.filter((turn) =>
    turn.workerDispatchIds?.some((id) => activeWorkers.has(id))
  )
  const delivery = data.messages.findLast((message) => message.deliveryCommit)
  const clock = (at: number) => uiDateTimeFormat({ hour: '2-digit', minute: '2-digit' }).format(at)
  return (
    <div className="scrollbar-sleek min-h-0 space-y-5 overflow-y-auto p-4">
      {runs?.map((run) => {
        const prefix = `@${run.botName}`
        const title = botChatPreviewText(run.assignment)
        const assignment =
          title.startsWith(prefix) && /^[:：,，\s]/u.test(title.slice(prefix.length))
            ? title.slice(prefix.length).replace(/^[:：,，\s]+/u, '')
            : title
        const needsReply = Boolean(sessions.get(run.sessionId)?.prompts.length)
        const state = needsReply
          ? t('room.needsYou', 'Needs your input')
          : run.state === 'pending'
            ? t('messenger.waitingWorkspace', 'Queued for workspace')
            : run.state === 'unverified'
              ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
              : t('messenger.running', 'Running')
        const contact = bots.find((b) => b.id === run.botId && b.hostId === group.hostId)
        return (
          <section key={run.operationId} className="room-assignment">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 text-xs font-medium text-callout-note">
                <Activity className="size-3.5" />
                {state}
              </span>
              {run.post && (
                <time className="text-xs text-muted-foreground">{clock(run.post.at)}</time>
              )}
            </div>
            <h4 className="line-clamp-3 break-words text-base font-semibold leading-snug">
              {assignment || botChatPreviewText(run.source?.text ?? '') || run.botName}
            </h4>
            <div className="flex items-center gap-2 text-sm">
              <BotAvatar
                bot={
                  contact ?? {
                    id: run.botId,
                    name: run.botName,
                    hostId: group.hostId,
                    avatar: null
                  }
                }
                className="size-6 rounded-md"
              />
              <span>{run.botName}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {isReadOnlyProjectChatSession(run.sessionId)
                  ? t('room.discussion', 'Discussion')
                  : t('room.assignee', 'Assignee')}
              </span>
            </div>
            {run.source && (
              <div className="room-task-trail">
                <button type="button" onClick={() => onRead(run.source!.id)}>
                  <UserRound />
                  <span>
                    <strong>
                      {t('room.requestedBy', 'Request from {{name}}', {
                        name: run.source.author ?? t('bots.groups.you', 'You')
                      })}
                    </strong>
                    <span className="line-clamp-2">{botChatPreviewText(run.source.text)}</span>
                  </span>
                </button>
                {run.post?.from && run.post.id !== run.source.id && (
                  <button type="button" onClick={() => onRead(run.post!.id)}>
                    <GitPullRequest />
                    <span>
                      <strong>
                        {t('room.handoff', '{{from}} assigned this to {{to}}', {
                          from: run.post.from,
                          to: run.botName
                        })}
                      </strong>
                      {clock(run.post.at)}
                    </span>
                  </button>
                )}
              </div>
            )}
          </section>
        )
      })}
      {!runs?.length && !data.activeWorkerCount && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck className="size-4" />
          {runs
            ? t('messenger.noActiveTasks', 'No active assignments')
            : t('messenger.statusUnavailable', 'Status unavailable')}
        </div>
      )}
      {!!data.activeWorkerCount && (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">
            {t('room.executions', 'Background work')} · {data.activeWorkerCount}
          </h4>
          {workers.map((turn) => (
            <ProjectChatTurnWorkers
              key={turn.operationId}
              turn={{
                ...turn,
                workerDispatchIds: turn.workerDispatchIds?.filter((id) => activeWorkers.has(id))
              }}
              hostId={group.hostId}
              visible
              initialOpen
            />
          ))}
        </section>
      )}
      {delivery?.deliveryCommit && (
        <section>
          <h4 className="mb-2 text-sm font-semibold">
            {t('room.latestDelivery', 'Latest delivery')}
          </h4>
          <ProjectChatDeliveryCommit
            group={group}
            commit={delivery.deliveryCommit}
            subject={delivery.deliverySubject}
            files={delivery.deliveryFiles}
            count={delivery.deliveryFileCount}
            deliveryId={delivery.id}
            roomId={threadId ?? group.id}
          />
        </section>
      )}
      <ConversationFinishedWork data={data} turns={settled} sessions={sessions} onRead={onRead} />
      <details
        className="room-runtime-details"
        onToggle={(e) => setDetailsOpen(e.currentTarget.open)}
      >
        <summary>
          <ChevronRight className="size-4" />
          {t('room.runtimeDetails', 'Runtime and context')}
        </summary>
        <div className="mt-3">
          <h4 className="mb-2 text-sm font-semibold">
            {t('messenger.roomContext', 'Conversation context')}
          </h4>
          <p className="mb-3 text-xs text-muted-foreground">
            {t('messenger.loadedPosts', '{{count}} posts loaded', { count: data.messages.length })}
            {data.hasEarlier && (
              <> · {t('messenger.earlierHistory', 'Earlier history available')}</>
            )}
          </p>
          <p className="mb-3 text-xs text-muted-foreground">
            {t(
              'messenger.contextScope',
              'Each assignment has its own model context and can retrieve public messages from this conversation.'
            )}
          </p>
          {data.activeWorkerCount !== undefined && (
            <p className="mb-2 text-xs text-muted-foreground">
              {t('bots.activity.workers', 'Workers')} · {data.activeWorkerCount}
            </p>
          )}
          {head && (
            <Button
              variant="ghost"
              size="sm"
              className="mb-2 flex h-auto w-full flex-col items-start whitespace-normal text-left"
              onClick={() => onRead(head.id)}
            >
              <span className="text-xs text-muted-foreground">
                {t('messenger.indexedHead', 'Latest indexed message')}
              </span>
              <span className="line-clamp-2 break-all text-xs">
                {head.text || head.attachments.join(', ')}
              </span>
            </Button>
          )}
          {group.members.map((member) => {
            const run = runs?.findLast((r) => r.botId === member.botId && r.state === 'running')
            const turn = turns.find(
              (r) =>
                r.botId === member.botId && (r.memberSessionId ?? r.sessionId) === member.sessionId
            )
            const sessionId = run?.sessionId ?? turn?.sessionId
            const usage =
              (sessionId && sessions.get(sessionId)?.contextUsage) ||
              (turn?.sessionId === sessionId && turn?.frozenItems
                ? selectStructuredAgentContextUsage(turn.frozenItems)
                : null)
            const bot = bots.find((b) => b.hostId === group.hostId && b.id === member.botId)
            const name = run?.botName ?? turn?.botName ?? bot?.name ?? member.botId
            return (
              <div
                className="flex min-w-0 items-center gap-2 border-t py-2.5"
                key={member.sessionId}
              >
                <BotAvatar
                  bot={
                    bot ?? {
                      id: member.botId,
                      hostId: group.hostId,
                      name,
                      avatar: turn?.avatar ?? null
                    }
                  }
                  className="size-7 rounded-full"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{name}</p>
                  <p className="truncate font-mono text-xs text-muted-foreground">
                    {member.profile?.agent}{' '}
                    {member.profile && (
                      <>
                        {' '}
                        ·{' '}
                        {t('messenger.profileVersion', 'Role v{{version}}', {
                          version: member.profile.version
                        })}
                      </>
                    )}
                  </p>
                </div>
                {usage ? (
                  <NativeChatContextUsageRing usage={summarizeContextUsage(usage)} />
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t('messenger.tokensUnreported', 'Tokens unreported')}
                  </span>
                )}
              </div>
            )
          })}
        </div>
        {group.taskWorkspace && (
          <section>
            <h4 className="mb-2 text-sm font-semibold">
              {t('messenger.workingFolder', 'Working folder')}
            </h4>
            <p className="select-text break-all font-mono text-xs">{group.taskWorkspace.path}</p>
            {group.taskWorkspace.kind === 'git' && (
              <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                {group.taskWorkspace.branch}
              </p>
            )}
          </section>
        )}
      </details>
    </div>
  )
}
