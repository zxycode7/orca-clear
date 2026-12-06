import { ConversationInspectorContext } from '@/components/messenger/conversation-inspector-context'
import { useContext, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ChevronRight, GitCommitHorizontal } from 'lucide-react'
import { botTarget } from '@/lib/bot-hosts'
import { getRuntimeGitCommitCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { useAppStore } from '@/store'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  commitDiffErrorMessage,
  runLatestCommitDiffOpen
} from '../right-sidebar/source-control/sync/git-history-commit-compare'

export function ProjectChatDeliveryCommit({
  group,
  commit,
  deliveryId,
  roomId,
  path,
  files,
  count,
  subject
}: {
  group: BotGroup
  commit: string
  deliveryId: string
  roomId: string
  path?: string
  files?: string[]
  subject?: string
  count?: number
}) {
  const t = useTranslate()
  const inspect = useContext(ConversationInspectorContext)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const workspace = group.taskWorkspace
  if (workspace?.kind !== 'git') {
    return <code>{commit}</code>
  }
  const target = botTarget(group)
  const open = () =>
    runLatestCommitDiffOpen(
      JSON.stringify([group.hostId, group.id, commit]),
      () =>
        getRuntimeGitCommitCompare(
          {
            target,
            worktreeId: workspace.workspaceId,
            worktreePath: workspace.path
          },
          commit
        ),
      () => alive.current,
      (compare) => {
        if (compare.summary.status !== 'ready' || compare.summary.commitOid !== commit) {
          throw new Error(compare.summary.errorMessage ?? commitDiffErrorMessage())
        }
        const state = useAppStore.getState()
        if (!inspect) {
          state.setActiveView('terminal')
        }
        const fileId = state.openCommitAllDiffs(
          workspace.workspaceId,
          workspace.path,
          compare.summary,
          compare.entries,
          subject,
          undefined,
          {
            taskChatReview: { hostId: group.hostId, groupId: group.id, roomId, deliveryId },
            ...(inspect
              ? { selection: 'none' as const }
              : { placementWorkspaceId: folderWorkspaceKey(group.folderWorkspaceId) }),
            executionHostId: group.hostId,
            runtimeEnvironmentId: runtimeTargetEnvironmentId(target)
          }
        )
        inspect?.({ kind: 'commit', fileId, path })
      },
      (error) => toast.error(commitDiffErrorMessage(error))
    )
  if (path) {
    return (
      <button
        type="button"
        className="room-resource-link"
        aria-label={t('room.reviewPath', 'Review changes to {{path}}', { path })}
        title={path}
        onClick={() => void open()}
      >
        <GitCommitHorizontal className="size-4" />
        {t('room.codeReview', 'Code review')}
        <ChevronRight className="size-3.5" />
      </button>
    )
  }
  return (
    <button
      type="button"
      className="room-delivery"
      title={commit}
      aria-label={t('projectChats.reviewCommit', 'Review commit {{sha}}', {
        sha: commit.slice(0, 12)
      })}
      onClick={() => void open()}
    >
      <span className="room-delivery-icon">
        <GitCommitHorizontal />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <strong className="block text-sm font-medium">
          {subject || t('room.reviewDelivery', 'Review delivered changes')}
        </strong>
        <span className="block truncate font-mono text-xs text-muted-foreground">
          {files?.[0] ?? commit.slice(0, 12)}
        </span>
        {count !== undefined && (
          <span className="block text-xs text-muted-foreground">
            {t('room.changedFiles', 'Changed files · {{count}}', { count })} ·{' '}
            <code>{commit.slice(0, 8)}</code>
          </span>
        )}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}
