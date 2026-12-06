import { appRailAccount } from '@/components/app-rail/AppRailAccountMenu'
import { useAppStore } from '@/store'
import { UserRound } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { BotGroupRoomRow } from '../../../../shared/bots/bot-group-room-order'
import type { ComponentProps, ReactNode } from 'react'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../../../shared/bots/bot-group'
import { MessageRow } from '../native-chat/messages/rows/NativeChatMessageRow'
import { BotGroupPeerRequestLine } from './BotGroupPeerRequestLine'
import { BotGroupRemoteAsk } from './BotGroupRemoteAsk'

function OwnerAvatar() {
  const t = useTranslate()
  const you = t('messenger.you', 'You')
  const initial = useAppStore((s) =>
    s.orcaProfileAuthStatus?.state === 'connected'
      ? appRailAccount(s.orcaProfileAuthStatus.cloud, you).initial
      : null
  )
  return (
    <span className="messenger-owner-avatar" role="img" aria-label={you}>
      {initial ?? <UserRound className="size-5" />}
    </span>
  )
}

export function BotGroupPost({
  message,
  sourceMessage,
  group,
  owner,
  date,
  atWake,
  runtimeContext,
  onScrollMessageToTop,
  renderTurn
}: {
  message: BotGroupMessage
  sourceMessage?: BotGroupMessage
  group?: BotGroup
  owner?: ComponentProps<typeof MessageRow>['message']
  date: boolean
  atWake: boolean
  runtimeContext: ComponentProps<typeof MessageRow>['runtimeContext']
  onScrollMessageToTop: ComponentProps<typeof MessageRow>['onScrollMessageToTop']
  renderTurn: (turn: BotGroupTurn) => ReactNode
}): React.JSX.Element {
  const locale = useIntlLocale()
  const sent = new Date(message.createdAt)
  return (
    <div className={atWake ? 'mb-0! space-y-3' : 'space-y-3'}>
      {date && (
        <p className="messenger-conversation-day pb-2 text-center text-xs text-chat-foreground-faint">
          <time dateTime={sent.toISOString()}>
            {sent.toLocaleDateString(locale, { month: 'short', day: 'numeric' })}
          </time>
        </p>
      )}
      {owner ? (
        <div className={group?.projectId ? 'messenger-owner-post' : undefined}>
          <MessageRow
            message={owner}
            expandSignal={false}
            structuredAttachments
            runtimeContext={runtimeContext}
            onScrollMessageToTop={onScrollMessageToTop}
          />
          {group?.projectId && <OwnerAvatar />}
        </div>
      ) : (
        <BotGroupPeerRequestLine message={sourceMessage ?? message} group={group} />
      )}
      {message.turns.map(renderTurn)}
      {message.remoteAsks?.map((ask) => (
        <BotGroupRemoteAsk key={ask.requestId} ask={ask} />
      ))}
    </div>
  )
}

export function startsChatDay(
  message: BotGroupMessage,
  previous: BotGroupRoomRow | undefined
): boolean {
  if (!previous) {
    return true
  }
  const prior = previous.kind === 'post' ? previous.message.createdAt : previous.turn.replyAt
  return (
    prior !== undefined &&
    new Date(prior).toDateString() !== new Date(message.createdAt).toDateString()
  )
}
