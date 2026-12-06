import { ConversationInspectorContext } from '@/components/messenger/conversation-inspector-context'
import { useContext, useEffect, useRef } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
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
  roomId
}: {
  group: BotGroup
  commit: string
  deliveryId: string
  roomId: string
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
          undefined,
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
        inspect?.({ kind: 'commit', fileId })
      },
      (error) => toast.error(commitDiffErrorMessage(error))
    )
  return (
    <Button
      variant="link"
      size="sm"
      className="max-w-full"
      title={commit}
      onClick={() => void open()}
    >
      {t('projectChats.reviewCommit', 'Review commit {{sha}}', { sha: commit.slice(0, 12) })}
    </Button>
  )
}
