import { MessengerWindowBar } from './MessengerWindowBar'
import { appendNativeChatDraftCache } from '@/components/native-chat/drafts/native-chat-draft-views'
import { clearProjectChatIntent, useProjectChatIntent } from '@/lib/project-chat-intent'
import { useConversationNavigation } from './use-conversation-navigation'
import { RoomNavigationContext } from './ConversationTabs'
import { ConversationWorkspaceHeader } from './ConversationWorkspaceHeader'
import { ProjectEntry } from './ProjectEntry'
import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { selectFrontTab } from '@/store/slices/tabs/active-tab-selection'
import { useBots } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { cancelBotGroupOpen, openBotGroup } from '@/lib/bot-group-catalog'
import { useProjectChatDirectory } from '@/lib/project-chat-directory'
import {
  lastProjectRoom,
  chatRoomDraftKey,
  selectChatProject,
  selectedChatProjectKey,
  markProjectHomeUsed
} from '@/lib/project-chat-selection'
import { adoptProjectChat } from '@/lib/project-chat-create'
import { cn } from '@/lib/class-names'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useBotHostLabels } from '@/components/bots/use-bot-host-label'
import { useOpenChatProject } from './use-open-chat-project'
import { useDirectConversation, directConversationWith } from './use-direct-conversation'
import type { BotAgent } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { ProjectConversationList } from './ProjectConversationList'
import { ConversationPane } from './ConversationPane'
import { MessengerRail, type MessengerSection } from './MessengerRail'

const Members = lazyWithRetry(() =>
  import('@/components/bots/ProjectChatMembersDialog').then((m) => ({
    default: m.ProjectChatMembersDialog
  }))
)
const NewContact = lazyWithRetry(() =>
  import('@/components/bots/NewBotDialog').then((m) => ({ default: m.NewBotDialog }))
)

export default function MessagesDesktop(): React.JSX.Element | null {
  const activeView = useAppStore((s) => s.activeView)
  const inMessages = activeView === 'messages'
  const intent = useProjectChatIntent()
  const hydrated = useAppStore((state) => state.persistedUIReady)
  useEffect(() => {
    if (hydrated) {
      markProjectHomeUsed()
    }
  }, [hydrated])
  const addProject = useOpenChatProject()
  const groups = useBotGroups()
  const { projects, project, rooms, supported } = useProjectChatDirectory(groups)
  const catalog = useBots(Boolean(project))
  const contacts = useMemo(
    () => catalog.filter((bot) => bot.hostId === (project?.hostId ?? 'local')),
    [catalog, project?.hostId]
  )
  const hosts = useBotHostLabels(useMemo(() => projects.map((p) => p.hostId), [projects]))
  const tab = useAppStore(selectFrontTab)
  const room =
    tab &&
    rooms.find(
      (g) => g.id === tab.entityId || g.threads?.some((thread) => thread.id === tab.entityId)
    )
  const [section, setSection] = useState<MessengerSection>('messages')
  const [invite, setInvite] = useState<{ id: string; agent?: BotAgent; draft?: string } | null>(
    null
  )
  const [contactId, setContactId] = useState<string | null>(null)
  const [creating, setCreating] = useState<'direct' | 'task' | 'contact' | null>(null)
  const [detail, setDetail] = useState(false)
  const [choosingProject, setChoosingProject] = useState(false)
  const {
    navigation,
    origin,
    room: currentRoom,
    roomId
  } = useConversationNavigation(
    project,
    rooms,
    section === 'messages' && !choosingProject ? room : null,
    tab?.entityId
  )
  const restored = useRef<string | null>(null)
  const lastSeen = useRef<{ project: string; room: string; entity: string } | null>(null)
  const contact = contacts.find((bot) => bot.id === contactId)
  const chooseSection = (next: MessengerSection | 'settings') => {
    if (next === 'settings') {
      const state = useAppStore.getState()
      state.openSettingsPage()
      state.openSettingsTarget({ pane: 'chat', repoId: null })
      return
    }
    if (next === 'messages') {
      navigation?.inspect(null)
    }
    useAppStore.getState().setActiveView('messages')
    setChoosingProject(false)
    cancelBotGroupOpen()
    setSection(next)
    setDetail(next === 'messages' && !inMessages && !!lastSeen.current)
  }
  const chooseProject = (key: string) => {
    const selection = projects.find((p) => p.key === key)
    if (!selection) {
      return
    }
    if (intent?.kind === 'adopt') {
      if (selection.hostId !== intent.group.hostId) {
        return
      }
      clearProjectChatIntent()
      void adoptProjectChat(selection, intent.group)
        .then((group) => {
          if (selectedChatProjectKey() === key) {
            open(group)
          }
        })
        .catch((e: unknown) => toast.error(botErrorText(e)))
    }
    cancelBotGroupOpen()
    useAppStore.getState().setActiveView('messages')
    setSection('messages')
    selectChatProject(key)
    setChoosingProject(false)
    restored.current = null
    setContactId(null)
    setCreating(null)
    setDetail(false)
  }
  const open = useCallback((group: BotGroup) => {
    setSection('messages')
    setDetail(true)
    void openBotGroup(group).catch((error: unknown) => toast.error(botErrorText(error)))
  }, [])
  useEffect(() => {
    if (intent?.bot && project && intent.bot.hostId !== project.hostId) {
      setChoosingProject(true)
      return
    }
    if (project && supported && intent && intent.kind !== 'adopt' && !choosingProject) {
      const existing = intent.resume && intent.bot && directConversationWith(rooms, intent.bot.id)
      if (existing) {
        if (intent.draft) {
          appendNativeChatDraftCache(chatRoomDraftKey(existing.id, existing.hostId), intent.draft)
        }
        clearProjectChatIntent()
        open(existing)
        return
      }
      setInvite(intent.bot ? { id: intent.bot.id, agent: intent.agent, draft: intent.draft } : null)
      setCreating(intent.kind)
      setSection('messages')
      clearProjectChatIntent()
    }
  }, [project, supported, intent, choosingProject, rooms, open])
  useEffect(() => {
    if (!inMessages) {
      restored.current = null
      return
    }
    if (choosingProject || !project || section !== 'messages') {
      return
    }
    if (room && tab) {
      lastSeen.current = { project: project.key, room: room.id, entity: tab.entityId }
      restored.current = project.key
      return
    }
    if (restored.current === project.key) {
      return
    }
    const previous = lastProjectRoom(project.key)
    const resume =
      rooms.find((g) => !g.archived && g.id === previous) ?? rooms.find((g) => !g.archived)
    if (!resume) {
      return
    }
    restored.current = project.key
    const last = lastSeen.current
    const entity =
      last?.project === project.key &&
      last.room === resume.id &&
      resume.threads?.some((thread) => thread.id === last.entity)
        ? last.entity
        : resume.id
    void openBotGroup(resume, entity).catch((e: unknown) => toast.error(botErrorText(e)))
  }, [project, room, rooms, section, choosingProject, inMessages, tab])
  const { sending, messageContact } = useDirectConversation(project, rooms, supported, open)
  const windowBar = (
    <MessengerWindowBar
      project={choosingProject || intent?.kind === 'adopt' ? undefined : project}
      onSettings={() => chooseSection('settings')}
      projects={projects}
      hosts={hosts}
      adding={addProject.busy}
      onChoose={chooseProject}
      onAdd={() =>
        void addProject.open().then((yes) => {
          const key = selectedChatProjectKey()
          if (yes && key) {
            chooseProject(key)
          }
        })
      }
    />
  )
  const rail = project && (
    <MessengerRail
      project={project}
      section={
        inMessages
          ? section
          : activeView === 'settings'
            ? 'settings'
            : activeView === 'terminal'
              ? 'workbench'
              : 'tools'
      }
      onChange={chooseSection}
      onProjects={() => {
        cancelBotGroupOpen()
        useAppStore.getState().setActiveView('messages')
        setSection('messages')
        setChoosingProject(true)
      }}
    />
  )
  const directory = project && (
    <ProjectConversationList
      project={project}
      section={section}
      rooms={rooms}
      unassigned={groups.filter((g) => !g.projectId && g.hostId === project.hostId)}
      contacts={contacts}
      activeRoom={currentRoom?.id}
      contact={contact}
      supported={supported}
      detail={!!origin || detail}
      onCreate={(kind) => {
        useAppStore.getState().setActiveView('messages')
        setInvite(null)
        setCreating(kind)
      }}
      onOpen={open}
      onReveal={() => {
        useAppStore.getState().setActiveView('messages')
        setDetail(false)
      }}
      onContact={(bot) => {
        setContactId(bot.id)
        setDetail(true)
      }}
    />
  )
  if (!inMessages) {
    return project ? (
      <RoomNavigationContext value={navigation}>
        <div className="messenger-native-title">{windowBar}</div>
        <div className="messenger-native-rail">{rail}</div>
        {origin && currentRoom && roomId && (
          <>
            <div className="messenger-workspace-directory">{directory}</div>
            <ConversationWorkspaceHeader
              group={currentRoom}
              roomId={roomId}
              projectIsGit={!!project.hasGit}
            />
          </>
        )}
      </RoomNavigationContext>
    ) : null
  }
  return (
    <div
      className="@container/messenger col-span-2 row-span-2 flex min-h-0 min-w-0 flex-col bg-background"
      data-messenger=""
    >
      {windowBar}
      {!project || choosingProject || intent?.kind === 'adopt' ? (
        <ProjectEntry
          projects={
            intent?.kind === 'adopt'
              ? projects.filter((p) => p.hostId === intent.group.hostId)
              : intent?.bot
                ? projects.filter((p) => p.hostId === intent.bot?.hostId)
                : projects
          }
          active={project}
          hosts={hosts}
          adding={addProject.busy}
          onChoose={(next) => chooseProject(next.key)}
          onAdd={() =>
            void addProject.open().then((selected) => {
              if (selected) {
                setChoosingProject(false)
                setCreating(null)
                setDetail(false)
              }
            })
          }
          onBack={() => {
            clearProjectChatIntent()
            setChoosingProject(false)
          }}
        />
      ) : (
        <div className="messenger-desktop-body flex min-h-0 flex-1">
          <div className={cn('flex', detail && '@max-[660px]/messenger:hidden')}>{rail}</div>
          {directory}
          <RoomNavigationContext value={navigation}>
            <ConversationPane
              section={section}
              detail={detail}
              room={room}
              tab={tab}
              contact={contact}
              supported={supported}
              sending={sending}
              contacts={contacts}
              rooms={rooms}
              onRoom={open}
              onBack={() => setDetail(false)}
              onMessage={(bot) => void messageContact(bot)}
              onCreate={(kind) => {
                setInvite(null)
                setCreating(kind)
              }}
            />
          </RoomNavigationContext>
          <Suspense fallback={null}>
            {project && (creating === 'direct' || creating === 'task') && (
              <Members
                key={project.key}
                project={project}
                kind={creating}
                initialContact={invite ?? undefined}
                onClose={() => setCreating(null)}
                onCreated={() => {
                  setSection('messages')
                  setDetail(true)
                }}
              />
            )}
            {creating === 'contact' && (
              <NewContact
                open
                takingOver
                openHomeAfterCreate={false}
                hosts={[project.hostId]}
                onOpenChange={(next) => {
                  if (!next) {
                    setCreating(null)
                  }
                }}
                onCreated={(bot) => {
                  setContactId(bot.id)
                  setSection('contacts')
                  setDetail(true)
                }}
              />
            )}
          </Suspense>
        </div>
      )}
    </div>
  )
}
