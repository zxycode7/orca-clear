import { formatRuntimePathForDisplay } from '../../../../shared/file-access/cross-platform-path'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store'
import { markOnboardingProjectAdded } from '@/components/onboarding/onboarding-project-checklist'
import { botErrorText } from '@/components/bots/bot-presentation'
import { projectChatKey, selectChatProject } from '@/lib/project-chat-selection'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'

async function chooseFolder(): Promise<boolean> {
  const path = await window.api.repos.pickDirectory()
  if (!path) {
    return false
  }
  const state = useAppStore.getState()
  const options = { runtimeEnvironmentId: null }
  const nativePath = formatRuntimePathForDisplay(path)
  const existing = state.repos.find(
    (repo) =>
      getRepoExecutionHostId(repo) === 'local' &&
      formatRuntimePathForDisplay(repo.path) === nativePath
  )
  const scan = existing ? null : await state.scanNestedRepos(path, undefined, options)
  const repo =
    existing ??
    (scan &&
      (await state.addRepoPath(
        path,
        scan.selectedPathKind === 'non_git_folder' ? 'folder' : 'git',
        options
      )))
  if (repo) {
    selectChatProject(projectChatKey(getRepoExecutionHostId(repo), repo.id))
    await markOnboardingProjectAdded('addedRepo')
    return true
  }
  return false
}

export function useOpenChatProject() {
  const choosing = useRef(false)
  const [busy, setBusy] = useState(false)
  const open = async (): Promise<boolean> => {
    if (choosing.current) {
      return false
    }
    choosing.current = true
    setBusy(true)
    return chooseFolder()
      .catch((error: unknown) => {
        toast.error(botErrorText(error))
        return false
      })
      .finally(() => {
        choosing.current = false
        setBusy(false)
      })
  }
  return { open, busy }
}
