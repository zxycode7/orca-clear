import { useState } from 'react'
import { Archive, FolderOpen, Search, Settings, ListTree } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { callBotGroupRpc } from '@/lib/bot-group-rpc'
import { activateAndRevealWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotTaskFolderChange } from '../../../../shared/bots/bot-task-workspace'
import { useBotAccessPlace } from './use-bot-access-place'
import { ProjectChatHistory } from './ProjectChatHistory'
import { ProjectChatMembersDialog } from './ProjectChatMembersDialog'
import { botErrorText } from './bot-presentation'
import { refreshBotHostGroups } from '@/lib/bot-group-list'

export function ProjectChatHeader({
  group,
  offline,
  onChange
}: {
  group: BotGroup
  offline: boolean
  onChange: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [panel, setPanel] = useState<'members' | 'history' | 'changes' | null>(null)
  const [folderChanges, setFolderChanges] = useState<BotTaskFolderChange[]>([])
  const [nextCursor, setNextCursor] = useState<string>()
  const [busy, setBusy] = useState(false)
  const place = useBotAccessPlace(group.hostId)
  const ws = group.taskWorkspace
  const operate = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (e) {
      toast.error(botErrorText(e))
    }
    setBusy(false)
  }
  const loadChanges = async (after?: string) => {
    const page = await callBotRpc<{ changes: BotTaskFolderChange[]; nextCursor?: string }>(
      group,
      'bots.groups.workspaceChanges',
      { groupId: group.id, after }
    )
    setFolderChanges((previous) => (after ? [...previous, ...page.changes] : page.changes))
    setNextCursor(page.nextCursor)
    setPanel('changes')
  }
  const openWorkspace = async () => {
    if (!ws) {
      return
    }
    const state = useAppStore.getState()
    await (ws.kind === 'git'
      ? state.fetchWorktrees(ws.repoId, { executionHostId: group.hostId })
      : state.fetchFolderWorkspaces({
          runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(group))
        }))
    const outcome = activateAndRevealWorkspaceWithOutcome(ws.workspaceId, {
      executionHostId: group.hostId
    })
    if ('opened' in outcome && ws.kind === 'git') {
      state.setRightSidebarTab('source-control')
      state.setRightSidebarOpen(true)
    }
    if ('refused' in outcome && !outcome.refused.failureNotified) {
      throw new Error(t('projectChats.missingWorkspace', 'This workspace is unavailable.'))
    }
  }
  const action = (label: string, icon: React.ReactNode, run: () => void) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          onClick={run}
          disabled={busy || offline}
        >
          {icon}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
  return (
    <header className="flex min-w-0 items-center gap-1 border-b px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold">{group.name}</div>
        {offline && (
          <p role="status" className="text-xs text-muted-foreground">
            {t('projectChats.hostOffline', '{{host}} is offline. Reconnect to send.', {
              host: place.computer
            })}
          </p>
        )}
        {ws && (
          <div className="truncate font-mono text-xs text-muted-foreground">
            {ws.kind === 'git' ? ws.branch : ws.path}
          </div>
        )}
      </div>
      {action(t('projectChats.history', 'Chat history'), <Search />, () => setPanel('history'))}
      {ws &&
        action(
          t('projectChats.openWorkspace', 'Open task workspace'),
          <FolderOpen />,
          () => void operate(openWorkspace)
        )}
      {ws?.kind === 'folder' &&
        action(
          t('projectChats.folderChanges', 'Folder changes'),
          <ListTree />,
          () => void operate(() => loadChanges())
        )}
      {!group.archived &&
        action(t('bots.groups.panel.settings', 'Group settings…'), <Settings />, () =>
          setPanel('members')
        )}
      {action(
        group.archived
          ? t('projectChats.restore', 'Restore {{name}}', { name: group.name })
          : t('projectChats.archive', 'Archive chat'),
        <Archive />,
        () =>
          void operate(async () => {
            const { group: saved } = await callBotGroupRpc<{ group: BotGroup }>(
              group,
              'bots.groups.update',
              { groupId: group.id, revision: group.revision, archived: !group.archived }
            )
            onChange(saved)
            if (saved.archived && ws) {
              const status = await callBotRpc<{
                workingChanges: number | null
                unmergedCommits: number | null
              }>(group, 'bots.groups.workspaceStatus', { groupId: group.id }).catch(() => null)
              const unknown = t('projectChats.unknownCount', 'Unknown')
              const files = t('projectChats.archiveChanges', 'Changed files: {{value}}', {
                value: status?.workingChanges ?? unknown
              })
              const ahead = t('projectChats.archiveAhead', 'Commits ahead of base: {{value}}', {
                value: status?.unmergedCommits ?? unknown
              })
              toast(files, { description: ws.kind === 'git' ? ahead : undefined })
            }
            await refreshBotHostGroups(group.hostId)
          })
      )}
      {panel === 'members' && group.projectId && (
        <ProjectChatMembersDialog
          project={{ id: group.projectId, name: ws?.path ?? group.name, hostId: group.hostId }}
          kind={group.conversationKind ?? 'task'}
          group={group}
          onUpdated={onChange}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'history' && <ProjectChatHistory group={group} onClose={() => setPanel(null)} />}
      {panel === 'changes' && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) {
              setPanel(null)
            }
          }}
        >
          <DialogContent scrollable aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t('projectChats.folderChanges', 'Folder changes')}</DialogTitle>
            </DialogHeader>
            <div className="scrollbar-sleek max-h-80 overflow-y-auto">
              {folderChanges.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t('projectChats.clean', 'No changed files')}
                </p>
              ) : (
                folderChanges.map((change) => (
                  <div className="flex min-w-0 gap-2 py-1 text-sm" key={change.path}>
                    <span className="min-w-0 flex-1 break-all font-mono">{change.path}</span>
                    <span className="text-xs text-muted-foreground">
                      {change.kind === 'added'
                        ? t('projectChats.added', 'Added')
                        : change.kind === 'deleted'
                          ? t('projectChats.deleted', 'Deleted')
                          : t('projectChats.modified', 'Modified')}
                    </span>
                    {change.applyRevision && !change.conflict && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={busy}
                        onClick={() =>
                          void operate(async () => {
                            await callBotRpc(group, 'bots.groups.applyFolderChange', {
                              groupId: group.id,
                              path: change.path,
                              revision: change.applyRevision
                            })
                            await loadChanges()
                          })
                        }
                      >
                        {t('projectChats.applyChange', 'Apply to project')}
                      </Button>
                    )}
                    {change.conflict && (
                      <span className="text-xs text-destructive">
                        {t('projectChats.conflict', 'Conflict')}
                      </span>
                    )}
                  </div>
                ))
              )}
              {nextCursor && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void operate(() => loadChanges(nextCursor))}
                >
                  {t('projectChats.moreChanges', 'Load more changes')}
                </Button>
              )}
            </div>
          </DialogContent>
        </Dialog>
      )}
    </header>
  )
}
