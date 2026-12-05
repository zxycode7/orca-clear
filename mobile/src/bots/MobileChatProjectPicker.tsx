import { formatRuntimePathForDisplay } from '../../../src/shared/file-access/cross-platform-path'
import { supportsProjectChats } from './project-chat-host-compatibility'
import { ActivityIndicator, Pressable, Text } from 'react-native'
import { useEffect, useState } from 'react'
import { Folder } from 'lucide-react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColors } from '../theme/use-mobile-color-scheme'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { listHostRepos, type ListedRepo } from '../worktree/repositories/server-repos'

export function MobileChatProjectPicker({
  client,
  hostName,
  contactName,
  onChoose,
  pendingProject,
  onClose
}: {
  client: RpcClient
  hostName?: string
  contactName?: string
  pendingProject?: string | null
  onChoose: (id: string) => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const [projects, setProjects] = useState<ListedRepo[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [unsupported, setUnsupported] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    setProjects(null)
    setFailed(false)
    setUnsupported(false)
    void supportsProjectChats(client)
      .then((supported) => {
        if (!supported) {
          if (current) {
            setUnsupported(true)
          }
          return []
        }
        return listHostRepos(client)
      })
      .then((rows) => {
        if (!current) {
          return
        }
        if (!rows) {
          setFailed(true)
          return
        }
        setProjects(
          rows.filter(
            (repo) =>
              !repo.connectionId && (!repo.executionHostId || repo.executionHostId === 'local')
          )
        )
      })
      .catch(() => {
        if (current) {
          setFailed(true)
        }
      })
    return () => {
      current = false
    }
  }, [client, attempt])
  return (
    <BottomDrawer visible onClose={onClose}>
      <SheetHeader
        title={
          contactName
            ? t('messenger.chooseFor', 'Choose a project for {{name}}', { name: contactName })
            : t('messenger.chooseProject', 'Choose a project')
        }
        leading={{ label: t('bots.groups.cancel', 'Cancel'), onPress: onClose }}
      />
      <ListGroup>
        {projects?.map((project) => (
          <ListRow
            key={project.id}
            disabled={Boolean(pendingProject)}
            accessory={
              pendingProject === project.id ? <ActivityIndicator size="small" /> : undefined
            }
            title={project.displayName ?? project.path ?? project.id}
            subtitle={project.path ? formatRuntimePathForDisplay(project.path) : hostName}
            leading={<Folder size={20} color={colors.textSecondary} />}
            onPress={() => onChoose(project.id)}
          />
        ))}
        {unsupported ? (
          <ListRow
            title={t('messenger.hostUpdate', 'Update this host to start project conversations.')}
          />
        ) : failed ? (
          <ListRow
            title={t('messenger.retryProjects', 'Reload projects')}
            onPress={() => setAttempt((n) => n + 1)}
          />
        ) : projects?.length === 0 ? (
          <ListRow
            title={t('messenger.mobileEmpty', 'Open a project folder on the host first.')}
            subtitle={hostName}
          />
        ) : !projects ? (
          <ListRow title={t('messenger.loadingProjects', 'Loading projects…')} />
        ) : null}
      </ListGroup>
    </BottomDrawer>
  )
}

export function MobileUnassignedChatNotice({
  group,
  onSelect
}: {
  group?: { projectId?: string }
  onSelect: () => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  if (!group || group.projectId) {
    return null
  }
  return (
    <Pressable accessibilityRole="button" onPress={onSelect}>
      <Text style={{ color: colors.textPrimary }}>
        {t('messenger.bindChat', 'Choose a project to continue this chat')}
      </Text>
    </Pressable>
  )
}
