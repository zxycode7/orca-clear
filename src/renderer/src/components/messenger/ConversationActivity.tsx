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
  const [head, setHead] = useState<ProjectChatHistoryPage['entries'][number]>()
  const latestPost = data.messages.at(-1)?.id
  const latestReply = data.messages.at(-1)?.turns.at(-1)?.replyAt
  useEffect(() => {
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
  }, [group.hostId, group.id, threadId, latestPost, latestReply, data.replyCursor, runs?.length])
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
  return (
    <div className="scrollbar-sleek min-h-0 space-y-6 overflow-y-auto p-4">
      <section>
        <h4 className="mb-2 text-sm font-semibold">{t('messenger.inFlight', 'In progress')}</h4>
        {runs?.map((run) => (
          <div key={run.operationId} className="space-y-1 border-b py-2">
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <strong className="truncate font-medium">{run.botName}</strong>
              <span className="shrink-0 text-xs text-muted-foreground">
                {run.state === 'pending'
                  ? t('messenger.waitingWorkspace', 'Queued for workspace')
                  : run.state === 'unverified'
                    ? t('bots.groups.deliveryUnconfirmed', 'Delivery unconfirmed')
                    : t('messenger.running', 'Running')}
              </span>
            </div>
            <p className="line-clamp-3 break-words text-xs text-muted-foreground">
              {run.assignment}
            </p>
            <p className="text-xs text-muted-foreground">
              {isReadOnlyProjectChatSession(run.sessionId)
                ? t('projectChats.readOnly', 'Read-only tools')
                : t('messenger.workspaceWriter', 'Workspace writer')}
            </p>
          </div>
        ))}
        {!runs?.length && (
          <p className="text-sm text-muted-foreground">
            {runs
              ? t('messenger.noActiveTasks', 'No active assignments')
              : t('messenger.statusUnavailable', 'Status unavailable')}
          </p>
        )}
        {data.activeWorkerCount !== undefined && (
          <p className="mt-2 text-xs text-muted-foreground">
            {t('bots.activity.workers', 'Workers')} · {data.activeWorkerCount}
          </p>
        )}
      </section>
      {settled.length > 0 && (
        <section>
          <h4 className="mb-2 text-sm font-semibold">
            {t('messenger.recentTasks', 'Recent assignments')}
          </h4>
          {settled.map((turn) => {
            const post = data.messages.find((m) =>
              m.turns.some((t) => t.operationId === turn.operationId)
            )
            return (
              <div key={turn.operationId} className="border-b py-2">
                <div className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate">{turn.botName}</span>
                  <span className="text-muted-foreground">
                    {turn.revoked
                      ? t('bots.groups.memberRemoved', 'Member removed')
                      : turn.error
                        ? t('messenger.failed', 'Failed')
                        : t('messenger.finished', 'Finished')}
                  </span>
                </div>
                {post && (
                  <button
                    type="button"
                    className="mt-1 line-clamp-2 text-left text-xs text-muted-foreground hover:underline"
                    onClick={() => onRead(post.id)}
                  >
                    {post.text}
                  </button>
                )}
              </div>
            )
          })}
        </section>
      )}
      <section>
        <h4 className="mb-2 text-sm font-semibold">
          {t('messenger.roomContext', 'Conversation context')}
        </h4>
        <p className="mb-3 text-xs text-muted-foreground">
          {t('messenger.loadedPosts', '{{count}} posts loaded', { count: data.messages.length })}
          {data.hasEarlier && <> · {t('messenger.earlierHistory', 'Earlier history available')}</>}
        </p>
        <p className="mb-3 text-xs text-muted-foreground">
          {t(
            'messenger.contextScope',
            'Each assignment has its own model context and can retrieve public messages from this conversation.'
          )}
        </p>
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
            <div className="flex min-w-0 items-center gap-2 border-t py-2.5" key={member.sessionId}>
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
      </section>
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
    </div>
  )
}
