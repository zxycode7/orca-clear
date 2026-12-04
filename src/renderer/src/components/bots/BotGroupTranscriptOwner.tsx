import { useMemo, type ReactNode } from 'react'
import { useAppStore } from '@/store'
import { selectFolderWorkspaces } from '@/store/workspaces/catalog/workspace-record-fields'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import {
  botGroupRoomRowTurns,
  type BotGroupRoomRow
} from '../../../../shared/bots/bot-group-room-order'
import { NativeChatTranscriptScope } from '../native-chat/native-chat-transcript-scope'
import { createNativeChatFileLinkExistence } from '../native-chat/links/actions/native-chat-file-link-existence'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { NativeChatFileLinkContext } from '../native-chat/links/actions/native-chat-file-link-context'
import { botTarget, type BotOnHost } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import {
  getRepoExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'

type GroupFileContext = {
  fileLinkContext: NativeChatFileLinkContext
  runtimeContext: RuntimeFileOperationArgs
  existence: ReturnType<typeof createNativeChatFileLinkExistence>
}
import type { BotTaskWorkspace } from '../../../../shared/bots/bot-task-workspace'

type FileOwner = { id: string; folderWorkspaceId: string }
type RoomFileOwner = FileOwner & BotOnHost & { taskWorkspace?: BotTaskWorkspace }
const noRows: readonly BotGroupRoomRow[] = []

/** Dispatched turns keep their working directory. Legacy bot files open beside the room's chat. */
export function useBotGroupFileContexts(
  bots: readonly FileOwner[],
  room: RoomFileOwner | undefined,
  tabId: string,
  timeline: readonly BotGroupRoomRow[] = noRows
) {
  const folders = useAppStore(selectFolderWorkspaces)
  const project = useMemo(() => createGroupFileContextProjection(), [])
  return useMemo(
    () => project(bots, room, folders, tabId, timeline),
    [project, bots, room, folders, tabId, timeline]
  )
}

function createGroupFileContextProjection() {
  const cache = new Map<string, GroupFileContext>()
  return (
    bots: readonly FileOwner[],
    room: RoomFileOwner | undefined,
    folders: readonly FolderWorkspace[],
    tabId: string,
    timeline: readonly BotGroupRoomRow[]
  ) => {
    const result = new Map<string, GroupFileContext>()
    if (!room) {
      cache.clear()
      return result
    }
    const hostId = room.hostId
    const target = botTarget(room)
    const hostFolders = new Map(
      folders
        .filter((folder) => !folder.connectionId && getRepoExecutionHostId(folder) === hostId)
        .map((folder) => [folder.id, folder])
    )
    const home = hostFolders.get(room.folderWorkspaceId)
    const add = (
      key: string,
      worktreeId: string,
      folderPath: string,
      openId = worktreeId,
      openPath = folderPath
    ) => {
      if (result.has(key)) {
        return
      }
      const fileLinkContext: NativeChatFileLinkContext = {
        worktreeId: openId,
        worktreePath: openPath,
        runtimeEnvironmentId: runtimeTargetEnvironmentId(target),
        sourceTabId: tabId,
        ...(worktreeId === openId ? {} : { pathBase: folderPath })
      }
      let context = cache.get(key)
      if (
        !context ||
        context.runtimeContext.target !== target ||
        context.runtimeContext.worktreeId !== worktreeId ||
        context.runtimeContext.worktreePath !== folderPath ||
        context.fileLinkContext.worktreeId !== fileLinkContext.worktreeId ||
        context.fileLinkContext.worktreePath !== fileLinkContext.worktreePath ||
        context.fileLinkContext.sourceTabId !== tabId
      ) {
        context = {
          fileLinkContext,
          runtimeContext: {
            target,
            worktreeId,
            worktreePath: folderPath,
            ...(hostId === LOCAL_EXECUTION_HOST_ID ? { expectedExecutionHostId: hostId } : {})
          },
          existence: createNativeChatFileLinkExistence({
            cwd: folderPath,
            worktreeId,
            worktreePath: folderPath,
            runtimeEnvironmentId: runtimeTargetEnvironmentId(target),
            connectionId: null
          })
        }
        cache.set(key, context)
      }
      result.set(key, context)
    }
    if (home) {
      for (const owner of [...bots, room]) {
        const folder = hostFolders.get(owner.folderWorkspaceId)
        if (folder) {
          add(
            owner.id,
            folderWorkspaceKey(folder.id),
            folder.folderPath,
            folderWorkspaceKey(home.id),
            home.folderPath
          )
        }
      }
    }
    const workspace = room.taskWorkspace
    if (workspace) {
      add(workspace.workspaceId, workspace.workspaceId, workspace.path)
      result.set(room.id, result.get(workspace.workspaceId)!)
    }
    for (const row of timeline) {
      for (const turn of botGroupRoomRowTurns(row)) {
        if (turn.workspace) {
          add(turn.workspace.workspaceId, turn.workspace.workspaceId, turn.workspace.path)
        }
      }
    }
    for (const id of cache.keys()) {
      if (!result.has(id)) {
        cache.delete(id)
      }
    }
    return result
  }
}

export function BotGroupTranscriptOwner({
  context,
  sessionId,
  tabId,
  isVisible,
  children
}: {
  context: GroupFileContext | null
  sessionId: string | null
  tabId: string
  isVisible: boolean
  children: ReactNode
}) {
  const visualOwner = useMemo(
    () =>
      context && sessionId
        ? {
            target: context.runtimeContext.target,
            sessionId,
            tabId,
            worktreeId: context.fileLinkContext.worktreeId
          }
        : null,
    [context, sessionId, tabId]
  )
  const image = useMemo(
    () => ({
      fileLinkContext: context?.fileLinkContext ?? null,
      runtimeContext: context?.runtimeContext ?? null,
      sessionId,
      isVisible
    }),
    [context, sessionId, isVisible]
  )
  return (
    <NativeChatTranscriptScope
      value={{ visualOwner, image, existence: context?.existence ?? null }}
    >
      {children}
    </NativeChatTranscriptScope>
  )
}
