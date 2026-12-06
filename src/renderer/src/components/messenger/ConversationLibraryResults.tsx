import { ArrowUpRight, FileText, GitCommitHorizontal, Link2, MessageSquare } from 'lucide-react'
import { useContext, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { botChatPreviewText } from '../../../../shared/bots/bot-chat-preview-text'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  ProjectChatHistoryEntry,
  ProjectChatResource
} from '../../../../shared/bots/project-chat-history'
import type { BotGroupRoomLinks } from '@/components/bots/use-bot-group-room-links'
import { useNativeChatFileLinkClick } from '@/components/native-chat/links/actions/use-native-chat-file-link-click'
import { RoomNavigationContext } from './ConversationTabs'
import { botTarget } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { ProjectChatDeliveryCommit } from '@/components/bots/ProjectChatDeliveryCommit'
import { Button } from '@/components/ui/button'

type Actions = {
  group: BotGroup
  roomId: string
  onRead: (id: string) => void
  links: BotGroupRoomLinks
  tabId: string
}
type Item = { key: string; entry: ProjectChatHistoryEntry; resource?: ProjectChatResource }
const icons = { file: FileText, link: Link2, delivery: GitCommitHorizontal, message: MessageSquare }

function ResourceAction({ item, group, roomId, onRead, links, tabId }: Actions & { item: Item }) {
  const nav = useContext(RoomNavigationContext)
  const { entry, resource } = item
  const workspace = entry.workspace
  const openFile = useNativeChatFileLinkClick(
    workspace
      ? {
          worktreeId: workspace.workspaceId,
          worktreePath: workspace.path,
          sourceTabId: tabId,
          runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(group))
        }
      : null,
    links.request,
    links.rootRef
  )
  if (!resource?.target) {
    return null
  }
  const { kind, target, label, commit } = resource
  if (kind === 'delivery' || commit) {
    return (
      <ProjectChatDeliveryCommit
        group={group}
        roomId={roomId}
        deliveryId={entry.messageId}
        commit={commit ?? target}
        path={commit ? label : undefined}
        subject={entry.deliverySubject}
      />
    )
  }
  return (
    <a
      title={target}
      className="room-resource-link"
      href={target}
      onClick={(event) => {
        if (kind === 'file' && workspace && openFile) {
          nav?.includeWorkspace(workspace.workspaceId)
          openFile(event, target)
        } else if (links.onLinkClick) {
          links.onLinkClick(event, target)
        } else {
          event.preventDefault()
          onRead(entry.id)
        }
      }}
    >
      {label}
      <ArrowUpRight className="size-3.5 shrink-0" />
    </a>
  )
}

export function ConversationLibraryResults({
  entries,
  ...actions
}: Actions & { entries: ProjectChatHistoryEntry[] }) {
  const t = useTranslate()
  const [selected, setSelected] = useState<string | null>(null)
  const [limit, setLimit] = useState(60)
  const items = useMemo(
    () =>
      entries.flatMap((entry): Item[] =>
        entry.resources?.length
          ? entry.resources.map((resource) => ({
              key: JSON.stringify([
                entry.id,
                resource.kind,
                resource.target,
                resource.commit,
                resource.label
              ]),
              entry,
              resource
            }))
          : [{ key: entry.id, entry }]
      ),
    [entries]
  )
  const current = items.find((item) => item.key === selected) ?? items[0]
  if (!current) {
    return null
  }
  const sender = (e: ProjectChatHistoryEntry) =>
    e.automated
      ? t('messenger.automations', 'Automations')
      : e.authorId === 'owner'
        ? t('bots.groups.you', 'You')
        : e.authorName
  const stamp = (e: ProjectChatHistoryEntry) =>
    uiDateTimeFormat({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(
      e.createdAt
    )
  const labels = {
    file: t('room.files', 'Files'),
    link: t('room.links', 'Links'),
    delivery: t('room.deliveries', 'Deliveries'),
    message: t('messenger.messages', 'Messages')
  }
  const title = ({ entry, resource }: Item) =>
    resource?.kind === 'delivery'
      ? (entry.deliverySubject ?? t('room.reviewDelivery', 'Review delivered changes'))
      : resource?.label || botChatPreviewText(entry.text) || entry.attachments.join(', ')
  const CurrentIcon = icons[current.resource?.kind ?? 'message']
  const preview = current.entry.deliverySubject || botChatPreviewText(current.entry.text)
  return (
    <div className="room-library-columns">
      <div className="min-w-0 space-y-1">
        {items.slice(0, limit).map((item) => {
          const { entry, resource } = item
          const kind = resource?.kind ?? 'message'
          const Icon = icons[kind]
          return (
            <article key={item.key} data-current={item.key === current.key} className="room-result">
              <div className="room-result-icon" data-kind={kind}>
                <Icon className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <button
                  className="block w-full text-left"
                  type="button"
                  aria-pressed={item.key === current.key}
                  onClick={() => setSelected(item.key)}
                >
                  <strong className="line-clamp-2 break-words text-sm font-medium">
                    {title(item)}
                  </strong>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {labels[kind]} · {sender(entry)} · {stamp(entry)}
                  </span>
                </button>
                <div className="room-inline-result-actions">
                  <ResourceAction item={item} {...actions} />
                  <Button size="xs" variant="link" onClick={() => actions.onRead(entry.id)}>
                    {t('room.source', 'View source message')}
                    <ArrowUpRight />
                  </Button>
                </div>
              </div>
            </article>
          )
        })}
        {items.length > limit && (
          <Button size="sm" variant="ghost" onClick={() => setLimit(limit + 60)}>
            {t('room.moreResults', 'Show more results')}
          </Button>
        )}
      </div>
      <aside className="room-result-detail" aria-label={t('room.details', 'Item details')}>
        <div className="room-result-icon" data-kind={current.resource?.kind ?? 'message'}>
          <CurrentIcon className="size-5" />
        </div>
        <h4 className="line-clamp-3 break-words font-semibold">{title(current)}</h4>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-xs">
          <dt>{t('gitGraph.author', 'Author')}</dt>
          <dd>{sender(current.entry)}</dd>
          <dt>{t('room.date', 'Date')}</dt>
          <dd>{stamp(current.entry)}</dd>
          <dt>{t('room.contentType', 'Content type')}</dt>
          <dd>{labels[current.resource?.kind ?? 'message']}</dd>
          <dt>{t('room.sourceRoom', 'Conversation')}</dt>
          <dd className="truncate">{actions.group.name}</dd>
        </dl>
        {current.resource && preview !== title(current) && (
          <p className="line-clamp-4 break-words text-sm text-muted-foreground">{preview}</p>
        )}
        <ResourceAction item={current} {...actions} />
        <Button size="sm" variant="outline" onClick={() => actions.onRead(current.entry.id)}>
          {t('room.source', 'View source message')}
          <ArrowUpRight />
        </Button>
      </aside>
    </div>
  )
}
