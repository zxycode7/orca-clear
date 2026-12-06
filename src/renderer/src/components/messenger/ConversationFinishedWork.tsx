import { ChevronRight } from 'lucide-react'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import { botGroupCompletedReply, type BotGroupTurn } from '../../../../shared/bots/bot-group'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import type { BotGroupSession } from '@/components/bots/BotGroupSessionReader'
import { useTranslate } from '@/i18n/use-translate'

export function ConversationFinishedWork({
  data,
  turns,
  sessions,
  onRead
}: {
  data: BotGroupTranscript
  turns: readonly BotGroupTurn[]
  sessions: ReadonlyMap<string, BotGroupSession>
  onRead: (id: string) => void
}) {
  const t = useTranslate()
  const posts = new Map(data.messages.map((m) => [m.id, m]))
  const byOperation = new Map(
    data.messages.flatMap((m) => m.turns.map((turn) => [turn.operationId, m] as const))
  )
  const current = new Set(data.projectRuns?.map((run) => run.source?.id))
  const projects = new Map<string, { title: string; source: string; turns: BotGroupTurn[] }>()
  for (const turn of turns) {
    const post = byOperation.get(turn.operationId)
    if (!post) {
      continue
    }
    const rootId = post.rootRequestId ?? post.id
    if (current.has(rootId)) {
      continue
    }
    const previous = projects.get(rootId)
    if (previous) {
      previous.turns.push(turn)
      continue
    }
    const root = posts.get(rootId)
    const title = root?.agenda?.title ?? root?.text ?? (!post.answeredBy ? post.text : turn.botName)
    projects.set(rootId, {
      title: botChatPreviewText(title.slice(0, 512)),
      source: rootId,
      turns: [turn]
    })
  }
  if (!projects.size) {
    return null
  }
  return (
    <section className="space-y-2">
      <h4 className="text-sm font-semibold">{t('messenger.recentTasks', 'Recent assignments')}</h4>
      {[...projects.values()].slice(0, 6).map((task) => (
        <details key={task.source} className="room-finished-task">
          <summary>
            <ChevronRight className="size-3.5 shrink-0" />
            <span className="line-clamp-2">{task.title}</span>
          </summary>
          <button
            type="button"
            className="my-2 text-xs text-callout-note hover:underline"
            onClick={() => onRead(task.source)}
          >
            {t('room.source', 'View source message')}
          </button>
          {task.turns.toReversed().map((turn) => {
            const session = sessions.get(turn.sessionId)
            const result =
              turn.answer ||
              turn.reply ||
              botGroupCompletedReply(
                turn.frozenItems ??
                  session?.groupTurnItems(turn.operationId, turn.workerDispatchIds) ??
                  []
              )?.text
            return (
              <div key={turn.operationId} className="border-t py-2">
                <p className="flex items-baseline justify-between gap-2 text-xs font-medium">
                  {turn.botName}
                  <span className="text-muted-foreground">
                    {turn.revoked
                      ? t('bots.groups.memberRemoved', 'Member removed')
                      : turn.error
                        ? t('messenger.failed', 'Failed')
                        : t('messenger.finished', 'Finished')}
                  </span>
                </p>
                {result && (
                  <button
                    type="button"
                    className="mt-1 line-clamp-3 text-left text-xs text-muted-foreground hover:underline"
                    onClick={() => onRead(`reply:${turn.operationId}`)}
                  >
                    {botChatPreviewText(result.slice(0, 480))}
                  </button>
                )}
                {turn.error && (
                  <p className="mt-1 break-words text-xs text-destructive">{turn.error}</p>
                )}
              </div>
            )
          })}
        </details>
      ))}
    </section>
  )
}
