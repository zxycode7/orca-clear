import { Suspense } from 'react'
import { ArrowLeft, MessageCircle, UserRoundPlus } from 'lucide-react'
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
  hasContacts,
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
  hasContacts: boolean
  onBack: () => void
  onMessage: (bot: Bot) => void
  onCreate: (kind: 'direct' | 'contact') => void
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
            canMessage={supported}
            busy={sending}
            onMessage={() => onMessage(contact)}
          />
        ) : section === 'messages' && room && tab ? (
          <Room
            key={tab.id}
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
                : t('messenger.selectChat', 'Select a conversation')}
            </h2>
            {section === 'contacts' || !hasContacts ? (
              <Button variant="outline" size="sm" onClick={() => onCreate('contact')}>
                <UserRoundPlus />
                {t('messenger.newContact', 'Add contact')}
              </Button>
            ) : supported ? (
              <Button variant="outline" size="sm" onClick={() => onCreate('direct')}>
                <MessageCircle />
                {t('projectChats.newDirect', 'New direct chat')}
              </Button>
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
