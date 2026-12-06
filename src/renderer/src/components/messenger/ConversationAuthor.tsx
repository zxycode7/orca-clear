import { ChevronDown, Reply, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { useTranslate, useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ComponentProps } from 'react'

export function ConversationAuthor({
  bot,
  at,
  status,
  working,
  expanded,
  onDetails,
  onReply,
  onStop
}: {
  bot: ComponentProps<typeof BotAvatar>['bot']
  at?: number
  status?: string
  working: boolean
  expanded: boolean
  onDetails?: () => void
  onReply: () => void
  onStop?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  return (
    <div
      className="relative flex min-h-5 min-w-0 items-baseline gap-2 pl-11"
      data-native-chat-turn-status={working ? 'active' : 'settled'}
    >
      <BotAvatar bot={bot} className="absolute left-0 top-0 size-9 rounded-full" />
      <span className="truncate text-sm font-semibold text-chat-foreground">{bot.name}</span>
      {status ? (
        <span role="status" className="text-xs text-chat-foreground-faint">
          {status}
        </span>
      ) : at ? (
        <time className="text-xs text-chat-foreground-faint" dateTime={new Date(at).toISOString()}>
          {new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })}
        </time>
      ) : null}
      <div className="ml-1 flex items-center gap-1 can-hover:opacity-0 group-hover/message:opacity-100 group-focus-within/message:opacity-100">
        {onDetails && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('messenger.activity', 'Work details')}
            title={t('messenger.activity', 'Work details')}
            aria-expanded={expanded}
            onClick={onDetails}
          >
            <ChevronDown className={cn('size-3.5', expanded && 'rotate-180')} />
          </Button>
        )}
        {onStop && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('bots.groups.stopValue', 'Stop {{value0}}', { value0: bot.name })}
            onClick={onStop}
          >
            <Square className="size-3" />
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t('bots.groups.replyToValue', 'Reply to {{value0}}', { value0: bot.name })}
          onClick={onReply}
        >
          <Reply className="size-3.5" />
        </Button>
      </div>
    </div>
  )
}
