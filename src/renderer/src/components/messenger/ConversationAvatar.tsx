import { Users } from 'lucide-react'
import { BotAvatar } from '@/components/bots/BotAvatar'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'

export function ConversationAvatar({
  group,
  members,
  className
}: {
  group: BotGroup
  members: readonly Bot[]
  className?: string
}): React.JSX.Element {
  if (group.conversationKind === 'direct' && members[0]) {
    return <BotAvatar bot={members[0]} className={cn('size-10 rounded-xl', className)} />
  }
  return (
    <span
      aria-hidden
      className={cn(
        'grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl bg-callout-note/10 text-callout-note',
        className
      )}
    >
      {members.length ? (
        <span className="grid size-full grid-cols-2 content-center items-center justify-items-center gap-px p-1">
          {members.slice(0, 4).map((bot) => (
            <BotAvatar
              key={bot.id}
              bot={bot}
              className="size-full aspect-square rounded-sm text-xs"
            />
          ))}
        </span>
      ) : (
        <Users className="size-5" />
      )}
    </span>
  )
}
