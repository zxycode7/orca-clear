import { Suspense, useMemo, useState } from 'react'
import { ArrowLeft, Layers, MessageCircle, UserRoundPlus, Users } from 'lucide-react'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { LocalAgentProbeResponse } from '../../../../shared/bots/local-agent-probe'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { getRepoMainWorktreeId } from '../../../../shared/worktree/id'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { cn } from '@/lib/class-names'
import type { ProjectChatTarget } from '@/lib/project-chat-create'
import { projectChatKey, useSelectedChatProject } from '@/lib/project-chat-selection'
import { useAppStore } from '@/store'
import { ContactProfile, MessengerEmpty } from './ContactDirectory'
import { LocalAgentHealthBanner } from './LocalAgentHealthBanner'
import type { MessengerSection } from './MessengerRail'
import { TeamPresetPickerDialog } from './TeamPresetPickerDialog'
import { useLocalAgentProbe } from './use-local-agent-probe'

const Room = lazyWithRetry(() =>
  import('@/components/bots/BotGroupChat').then((m) => ({ default: m.BotGroupChat }))
)

export type ConversationPaneProject = ProjectChatTarget & { workspaceId?: string }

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
  project: explicitProject,
  initialProbe,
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
  project?: ConversationPaneProject | null
  initialProbe?: LocalAgentProbeResponse | null
  onRoom: (group: BotGroup) => void
  onBack: () => void
  onMessage: (bot: Bot) => void
  onCreate: (kind: 'direct' | 'contact' | 'task') => void
}): React.JSX.Element {
  const t = useTranslate()
  const repos = useAppStore((s) => s.repos)
  const selectedKey = useSelectedChatProject()
  const [presetOpen, setPresetOpen] = useState(false)

  const activeProject = useMemo<ConversationPaneProject | null>(() => {
    if (explicitProject !== undefined) {
      return explicitProject
    }
    if (!selectedKey) {
      return null
    }
    for (const repo of repos) {
      const hostId = getRepoExecutionHostId(repo)
      if (projectChatKey(hostId, repo.id) === selectedKey) {
        return {
          id: repo.id,
          name: repo.displayName,
          hostId,
          workspaceId: getRepoMainWorktreeId(repo)
        }
      }
    }
    return null
  }, [explicitProject, repos, selectedKey])

  const hasOpenRoom = section === 'messages' && Boolean(room && tab)
  const hasActiveRooms = rooms.some((g) => !g.archived)
  const showMessagesEmpty = section === 'messages' && !hasOpenRoom
  const activeHostId = activeProject?.hostId ?? LOCAL_EXECUTION_HOST_ID
  const probeState = useLocalAgentProbe(activeHostId, {
    enabled: showMessagesEmpty && supported && initialProbe === undefined,
    controlledProbe: initialProbe
  })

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
        ) : hasOpenRoom && room && tab ? (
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
            <h2 className="text-base font-semibold tracking-tight">
              {section === 'contacts'
                ? t('messenger.selectContact', 'Select a contact')
                : hasActiveRooms
                  ? t('messenger.selectChat', 'Select a conversation')
                  : t('messenger.startFirst', 'Start the first conversation')}
            </h2>
            {section === 'contacts' ? (
              <Button variant="outline" size="sm" onClick={() => onCreate('contact')}>
                <UserRoundPlus />
                {t('messenger.newContact', 'Add contact')}
              </Button>
            ) : supported ? (
              <div className="flex w-full max-w-xl flex-col items-center gap-3">
                <LocalAgentHealthBanner
                  hostId={activeHostId}
                  workspaceId={activeProject?.workspaceId}
                  probe={probeState.probe}
                  loading={probeState.loading}
                  error={probeState.error}
                  onRefresh={probeState.refresh}
                />
                <div className="flex flex-wrap justify-center gap-2">
                  {!hasActiveRooms ? (
                    <>
                      <Button
                        variant="messenger-primary"
                        size="sm"
                        disabled={!activeProject}
                        onClick={() => setPresetOpen(true)}
                      >
                        <Layers />
                        {t('teamPresets.useTeamPreset', 'Use team preset')}
                      </Button>
                      {contacts.length > 0 ? (
                        <>
                          <Button variant="outline" size="sm" onClick={() => onCreate('direct')}>
                            <MessageCircle />
                            {t('projectChats.newDirect', 'New direct chat')}
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => onCreate('task')}>
                            <Users />
                            {t('projectChats.newTask', 'New group chat')}
                          </Button>
                        </>
                      ) : (
                        <Button variant="outline" size="sm" onClick={() => onCreate('contact')}>
                          <UserRoundPlus />
                          {t('messenger.newContact', 'Add contact')}
                        </Button>
                      )}
                    </>
                  ) : contacts.length > 0 ? (
                    <>
                      <Button
                        variant="messenger-primary"
                        size="sm"
                        onClick={() => onCreate('direct')}
                      >
                        <MessageCircle />
                        {t('projectChats.newDirect', 'New direct chat')}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!activeProject}
                        onClick={() => setPresetOpen(true)}
                      >
                        <Layers />
                        {t('teamPresets.useTeamPreset', 'Use team preset')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => onCreate('task')}>
                        <Users />
                        {t('projectChats.newTask', 'New group chat')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <Button
                        variant="messenger-primary"
                        size="sm"
                        disabled={!activeProject}
                        onClick={() => setPresetOpen(true)}
                      >
                        <Layers />
                        {t('teamPresets.useTeamPreset', 'Use team preset')}
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => onCreate('contact')}>
                        <UserRoundPlus />
                        {t('messenger.newContact', 'Add contact')}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {t('projectChats.unavailable', 'Project chats are unavailable on this host.')}
              </p>
            )}
          </MessengerEmpty>
        )}
      </Suspense>
      {presetOpen && activeProject && (
        <TeamPresetPickerDialog
          open={presetOpen}
          project={activeProject}
          probes={probeState.probe?.results ?? []}
          probing={probeState.loading}
          onRefreshProbes={probeState.refresh}
          onOpenChange={setPresetOpen}
          onCreated={onRoom}
        />
      )}
    </main>
  )
}
