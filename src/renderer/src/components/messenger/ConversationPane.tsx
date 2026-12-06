import { Suspense } from 'react'
import { ArrowLeft, MessageCircle, UserRoundPlus, Users } from 'lucide-react'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import { ContactProfile, MessengerEmpty } from './ContactDirectory'
import type { MessengerSection } from './MessengerRail'

const Room = lazyWithRetry(() =>
  import('@/components/bots/BotGroupChat').then((m) => ({ default: m.BotGroupChat }))
)

export function ConversationPane({
  section,
  detail,
  room,
  tab,
  contact,
  supported,
  sending,
  contacts,
  rooms,
  onRoom,
  onBack,
  onMessage,
  onCreate
}: {
  section: MessengerSection
  detail: boolean
  room?: BotGroup | null
  tab: Tab | null
  contact?: Bot
  supported: boolean
  sending: boolean
  contacts: readonly Bot[]
  rooms: readonly BotGroup[]
  onRoom: (group: BotGroup) => void
  onBack: () => void
  onMessage: (bot: Bot) => void
  onCreate: (kind: 'direct' | 'contact' | 'task') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <main
      className={cn(
        'flex min-h-0 min-w-0 flex-1 flex-col bg-chat-pane',
        !detail && '@max-[660px]/messenger:hidden'
      )}
    >
      <Button
        variant="ghost"
        size="sm"
        className="m-1 hidden self-start @max-[660px]/messenger:inline-flex"
        onClick={onBack}
      >
        <ArrowLeft />
        {section === 'messages'
          ? t('messenger.messages', 'Messages')
          : t('messenger.contacts', 'Contacts')}
      </Button>
      <Suspense fallback={null}>
        {section === 'contacts' && contact ? (
          <ContactProfile
            bot={contact}
            contacts={contacts}
            rooms={rooms}
            onRoom={onRoom}
            canMessage={supported}
            busy={sending}
            onMessage={() => onMessage(contact)}
          />
        ) : section === 'messages' && room && tab ? (
          <Room
            key={tab.id}
            messenger
            roomId={tab.entityId}
            hostId={room.hostId}
            tabId={tab.id}
            isVisible
            isFocusedGroup
          />
        ) : (
          <MessengerEmpty contacts={section === 'contacts'}>
            <h2 className="text-base font-semibold">
              {section === 'contacts'
                ? t('messenger.selectContact', 'Select a contact')
                : rooms.some((g) => !g.archived)
                  ? t('messenger.selectChat', 'Select a conversation')
                  : t('messenger.startFirst', 'Start the first conversation')}
            </h2>
            {section === 'contacts' || !contacts.length ? (
              <Button variant="outline" size="sm" onClick={() => onCreate('contact')}>
                <UserRoundPlus />
                {t('messenger.newContact', 'Add contact')}
              </Button>
            ) : supported ? (
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="messenger-primary" size="sm" onClick={() => onCreate('direct')}>
                  <MessageCircle />
                  {t('projectChats.newDirect', 'New direct chat')}
                </Button>
                <Button variant="outline" size="sm" onClick={() => onCreate('task')}>
                  <Users />
                  {t('projectChats.newTask', 'New group chat')}
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('projectChats.unavailable', 'Project chats are unavailable on this host.')}
              </p>
            )}
          </MessengerEmpty>
        )}
      </Suspense>
    </main>
  )
}
