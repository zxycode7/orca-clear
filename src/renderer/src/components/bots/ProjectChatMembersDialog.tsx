import { appendNativeChatDraftCache } from '../native-chat/drafts/native-chat-draft-views'
import {
  projectChatKey,
  selectedChatProjectKey,
  chatRoomDraftKey
} from '@/lib/project-chat-selection'
import { useAppStore } from '@/store'
import { Suspense, useId, useRef, useState } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'
import { Settings2, UserRoundPlus } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useBots } from '@/lib/bot-catalog'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { refreshBotHostGroups } from '@/lib/bot-group-list'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { createProjectChat, type ProjectChatTarget } from '@/lib/project-chat-create'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BOT_GROUP_NAME_MAX_LENGTH } from '../../../../shared/bots/bot-group-pick'
import { botErrorText, botFailureOf } from './bot-presentation'
import { BotGroupMemberRow } from './BotGroupMemberRow'
import { BotPickFilter, FILTER_FROM, filterByName } from './BotPickList'
import { ProjectChatMemberProfile, type MemberProfileDraft } from './ProjectChatMemberProfile'

const AddContact = lazyWithRetry(() =>
  import('./NewBotDialog').then((m) => ({ default: m.NewBotDialog }))
)

export type { ProjectChatTarget } from '@/lib/project-chat-create'

// Stopping a run or provisioning its worktree advances the room revision without editing this form.
function memberSettings(group: BotGroup): string {
  return JSON.stringify([
    group.name,
    group.archived === true,
    group.replyMode,
    group.members.map((member) => [member.botId, member.sessionId, member.profile?.version])
  ])
}

async function updateMembers(
  host: ProjectChatTarget,
  opening: BotGroup,
  changes: Record<string, unknown>
) {
  const update = (revision: number) =>
    callBotGroupRpc<{ group: BotGroup }>(host, 'bots.groups.update', {
      groupId: opening.id,
      revision,
      ...changes
    })
  try {
    return await update(opening.revision)
  } catch (error) {
    if (botFailureOf(error)?.code !== 'groupChanged') {
      throw error
    }
    const { group: latest } = await callBotGroupRpc<{ group: BotGroup }>(host, 'bots.groups.read', {
      groupId: opening.id
    })
    if (memberSettings(opening) !== memberSettings(latest)) {
      throw error
    }
    return update(latest.revision)
  }
}

export function ProjectChatMembersDialog({
  project,
  kind,
  group: openingGroup,
  onClose,
  onCreated,
  initialContact,
  onUpdated
}: {
  project: ProjectChatTarget
  kind: 'task' | 'direct'
  group?: BotGroup
  onClose: () => void
  initialContact?: { id: string; agent?: MemberProfileDraft['agent']; draft?: string }
  onCreated?: (group: BotGroup) => void
  onUpdated?: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [group] = useState(openingGroup)
  const bots = useBots().filter((bot) => bot.hostId === project.hostId)
  const [name, setName] = useState(group?.name ?? '')
  const [selected, setSelected] = useState<string[]>(
    () => group?.members.map((m) => m.botId) ?? (initialContact ? [initialContact.id] : [])
  )
  const [lead, setLead] = useState<string | null>(
    group?.replyMode.kind === 'bot' ? group.replyMode.botId : null
  )
  const [profiles, setProfiles] = useState<Record<string, MemberProfileDraft>>(() =>
    initialContact?.agent ? { [initialContact.id]: { agent: initialContact.agent } } : {}
  )
  const [editing, setEditing] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [addingContact, setAddingContact] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submitting = useRef(false)
  const creation = useRef<{ body: string; id: string } | null>(null)
  const nameId = useId()
  const leadId = useId()
  const direct = kind === 'direct'
  const picked = bots.filter((bot) => selected.includes(bot.id))
  const title = direct
    ? t('projectChats.direct', 'Direct chat')
    : t('projectChats.task', 'Group chat')
  const suggestedName = direct ? picked[0]?.name : picked.map((bot) => bot.name).join(' · ')
  const chatName = name.trim() || suggestedName?.slice(0, BOT_GROUP_NAME_MAX_LENGTH)
  const choose = (id: string) => {
    if (direct && group) {
      return
    }
    const next = selected.includes(id)
      ? selected.filter((key) => key !== id)
      : direct
        ? [id]
        : [...selected, id]
    setSelected(next)
    if (!group && !direct && selected.length === 0 && next.length === 1) {
      setLead(id)
    }
    if (lead && !next.includes(lead)) {
      setLead(null)
    }
    if (editing && !next.includes(editing)) {
      setEditing(null)
    }
  }
  const save = async () => {
    if (submitting.current || !selected.length || picked.length !== selected.length || !chatName) {
      return
    }
    const fromMessages = useAppStore.getState().activeView === 'messages'
    submitting.current = true
    setSaving(true)
    setError(null)
    const responder = direct ? selected[0] : lead
    const changes = {
      name: chatName,
      botIds: selected,
      replyMode: responder ? { kind: 'bot', botId: responder } : { kind: 'mentions' },
      memberProfiles: selected
        .filter((id) => profiles[id])
        .map((botId) => ({ botId, ...profiles[botId] }))
    }
    try {
      const body = JSON.stringify([project.hostId, project.id, kind, changes])
      if (!group && creation.current?.body !== body) {
        creation.current = { body, id: createNonSecureContextUuid() }
      }
      const { group: result } = group
        ? await updateMembers(project, group, changes)
        : await createProjectChat(project, kind, creation.current!.id, changes)
      if (group) {
        onUpdated?.(result)
      }
      onClose()
      // A created room survives failure to refresh its catalog or open its tab.
      void refreshBotHostGroups(project.hostId).catch((error) => toast.error(botErrorText(error)))
      if (
        !group &&
        (!fromMessages ||
          (useAppStore.getState().activeView === 'messages' &&
            selectedChatProjectKey() === projectChatKey(project.hostId, project.id)))
      ) {
        if (initialContact?.draft) {
          appendNativeChatDraftCache(
            chatRoomDraftKey(result.id, result.hostId),
            initialContact.draft
          )
        }
        onCreated?.(result)
        void openBotGroup(result).catch((error) => toast.error(botErrorText(error)))
      }
    } catch (cause) {
      setError(botErrorText(cause))
      submitting.current = false
      setSaving(false)
    }
  }
  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !submitting.current) {
            onClose()
          }
        }}
      >
        <DialogContent scrollable className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{group ? group.name : title}</DialogTitle>
            <DialogDescription>{project.name}</DialogDescription>
          </DialogHeader>
          {(!direct || group) && (
            <div className="grid gap-2">
              <Label htmlFor={nameId}>
                {direct ? t('bots.groups.name', 'Name') : t('projectChats.taskName', 'Group name')}
              </Label>
              <Input
                id={nameId}
                autoFocus
                value={name}
                maxLength={BOT_GROUP_NAME_MAX_LENGTH}
                disabled={saving}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
          )}
          <div className="grid gap-1">
            {bots.length >= FILTER_FROM && <BotPickFilter value={query} onChange={setQuery} />}
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-muted-foreground">
                {t('bots.groups.panel.members', 'Members')}
              </span>
              {(!direct || !group) && (
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="xs"
                  disabled={saving}
                  onClick={() => setAddingContact(true)}
                >
                  <UserRoundPlus />
                  {t('messenger.newContact', 'Add contact')}
                </Button>
              )}
            </div>
            {bots.length === 0 && (
              <p className="p-2 text-sm text-muted-foreground">
                {t('messenger.noContacts', 'No contacts yet')}
              </p>
            )}
            <div className="scrollbar-sleek max-h-72 space-y-1 overflow-y-auto">
              {filterByName(bots, query, (bot) => bot.name).map((bot) => {
                const chosen = selected.includes(bot.id)
                return (
                  <div key={bot.id}>
                    <div className="flex items-center gap-1">
                      <div className="min-w-0 flex-1">
                        <BotGroupMemberRow
                          bot={bot}
                          purpose={null}
                          on={chosen}
                          pop={false}
                          compact
                          showHost={false}
                          disabled={saving || (direct && Boolean(group))}
                          onToggle={() => choose(bot.id)}
                        />
                      </div>
                      {chosen && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          disabled={saving}
                          aria-expanded={editing === bot.id}
                          aria-label={t(
                            'projectChats.configureMember',
                            'Configure {{name}} in this chat',
                            { name: bot.name }
                          )}
                          onClick={() => setEditing(editing === bot.id ? null : bot.id)}
                        >
                          <Settings2 />
                        </Button>
                      )}
                    </div>
                    {chosen && editing === bot.id && (
                      <ProjectChatMemberProfile
                        bot={bot}
                        saved={group?.members.find((m) => m.botId === bot.id)?.profile}
                        draft={profiles[bot.id] ?? {}}
                        disabled={saving}
                        onChange={(next) => setProfiles((prev) => ({ ...prev, [bot.id]: next }))}
                      />
                    )}
                  </div>
                )
              })}
            </div>
          </div>
          {!direct && picked.length > 0 && (
            <div className="grid gap-2">
              <Label htmlFor={leadId}>{t('projectChats.lead', 'Lead contact')}</Label>
              <Select
                value={lead ? `member:${lead}` : 'mentions'}
                onValueChange={(v) => setLead(v === 'mentions' ? null : v.slice(7))}
                disabled={saving}
              >
                <SelectTrigger id={leadId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mentions">
                    {t('bots.groups.onlyWhenMentioned', 'Only when mentioned')}
                  </SelectItem>
                  {picked.map((bot) => (
                    <SelectItem key={bot.id} value={`member:${bot.id}`}>
                      {bot.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose} disabled={saving}>
              {t('bots.groups.cancel', 'Cancel')}
            </Button>
            <Button
              disabled={
                saving || !selected.length || picked.length !== selected.length || !chatName
              }
              onClick={() => void save()}
            >
              {saving
                ? t('bots.groups.saving', 'Saving…')
                : group
                  ? t('bots.groups.save', 'Save')
                  : t('bots.groups.create', 'Create')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {addingContact && (
        <Suspense fallback={null}>
          <AddContact
            open
            takingOver
            openHomeAfterCreate={false}
            hosts={[project.hostId]}
            onOpenChange={(on) => setAddingContact(on)}
            onCreated={(bot) => {
              setQuery('')
              choose(bot.id)
            }}
          />
        </Suspense>
      )}
    </>
  )
}
