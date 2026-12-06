import type { ComponentProps } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import { BotGroupPost, startsChatDay } from './BotGroupPost'
import type { botGroupOwnerRows } from './bot-group-transcript-rows'

type Props = Pick<
  ComponentProps<typeof BotGroupPost>,
  'group' | 'renderTurn' | 'runtimeContext' | 'onScrollMessageToTop'
> & {
  timeline: readonly BotGroupRoomRow[]
  ownerRows: ReturnType<typeof botGroupOwnerRows>
  loading: boolean
  hasEarlier?: boolean
  loadEarlier: () => void
}

export function BotGroupTimeline({
  group,
  timeline,
  ownerRows,
  loading,
  hasEarlier,
  loadEarlier,
  renderTurn,
  runtimeContext,
  onScrollMessageToTop
}: Props) {
  const t = useTranslate()
  return (
    <>
      {hasEarlier ? (
        <Button variant="ghost" size="sm" onClick={loadEarlier}>
          {t('bots.groups.loadEarlierMessages', 'Load earlier messages')}
        </Button>
      ) : null}
      {loading ? (
        <p className="text-sm text-chat-foreground-faint">
          {t('bots.groups.loadingGroup', 'Loading group…')}
        </p>
      ) : timeline.length === 0 ? (
        <div className="py-12 text-center">
          <h2 className="text-sm font-medium text-chat-foreground">{group?.name}</h2>
          <p className="mt-2 text-sm text-chat-foreground-faint">
            {group?.projectId
              ? group.replyMode.kind === 'mentions'
                ? t('projectChats.mentionHint', 'Mention a member to give them a task.')
                : t('projectChats.directHint', 'Send a message to get started.')
              : t(
                  'bots.groups.startAConversationWithThisGroupMentionBots',
                  'Start a conversation with this group. Mention bots with @Name or @everyone.'
                )}
          </p>
        </div>
      ) : (
        timeline.map((row, index) => {
          if (row.kind === 'turn') {
            return <div key={`turn:${row.turn.operationId}`}>{renderTurn(row.turn)}</div>
          }
          const { message } = row
          const next = timeline[index + 1]
          return (
            <BotGroupPost
              key={message.id}
              sourceMessage={row.sourceMessage}
              message={message}
              group={group}
              owner={ownerRows.get(message.id)}
              date={Boolean(group?.projectId) && startsChatDay(message, timeline[index - 1])}
              atWake={next?.kind === 'turn' && next.atWake}
              renderTurn={renderTurn}
              runtimeContext={runtimeContext}
              onScrollMessageToTop={onScrollMessageToTop}
            />
          )
        })
      )}
    </>
  )
}

export function isPublicAgendaRow(row: BotGroupRoomRow) {
  return row.kind === 'turn' ? !row.turn.agendaItem : row.message.agendaStep?.item === undefined
}

export function roomTimelineItemCount(timeline: readonly BotGroupRoomRow[]) {
  return timeline.reduce(
    (count, row) =>
      count +
      1 +
      (row.kind === 'post'
        ? row.message.turns.length +
          (row.message.remoteAsks?.filter((ask) => ask.reply).length ?? 0)
        : 0),
    0
  )
}
