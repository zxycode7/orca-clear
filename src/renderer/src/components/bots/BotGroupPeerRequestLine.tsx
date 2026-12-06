import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { ProjectChatDeliveryCommit } from './ProjectChatDeliveryCommit'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import { botGroupPeerLine } from '../../../../shared/bots/bot-group-peer-line'

/** A bot-to-bot hand-off: who asked whom, or whose reply the asker read, between the owner's messages. */
export function BotGroupPeerRequestLine({
  message,
  group
}: {
  message: BotGroupMessage
  group?: BotGroup
}): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  if (message.deliveryCommit && group) {
    return (
      <ProjectChatDeliveryCommit
        group={group}
        commit={message.deliveryCommit}
        subject={message.deliverySubject}
        files={message.deliveryFiles}
        count={message.deliveryFileCount}
        deliveryId={message.id}
        roomId={message.threadId ?? group.id}
      />
    )
  }
  const line = botGroupPeerLine(message)
  return (
    <p
      data-group-peer-request
      className={
        group?.projectId ? 'room-handoff' : 'text-center text-xs text-chat-foreground-faint'
      }
    >
      {line.kind === 'assigned'
        ? t('bots.groups.peerAssigned', '{{from}} assigned this to {{to}}', line)
        : line.kind === 'asked'
          ? t('bots.groups.peerAsked', '{{from}} asked {{to}}', line)
          : line.kind === 'told'
            ? t('bots.groups.peerTold', '{{from}} told {{to}}', line)
            : line.kind === 'read'
              ? t('bots.groups.peerReplyRead', "{{reader}} read {{peer}}'s reply", line)
              : line.kind === 'items'
                ? t('bots.groups.peerReadItems', '{{bot}} read an update to its items', line)
                : line.kind === 'paused'
                  ? t(
                      'bots.groups.handoffsPaused',
                      'Paused after {{count}} hand-offs. Reply to continue.',
                      line
                    )
                  : t('bots.groups.peerFollowedUp', '{{bot}} followed up', line)}
    </p>
  )
}
