import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { publishBotGroups } from '@/lib/bot-group-catalog-snapshot'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { SidebarProjectChats } from './SidebarProjectChats'

const repo = {
  id: 'orders',
  kind: 'folder' as const,
  path: '/projects/orders',
  displayName: 'Order service',
  badgeColor: '',
  addedAt: 1
}
const bot = makeTestBot({ id: 'architect', name: 'Architect' })
const task: BotGroup = {
  id: 'export',
  name: 'Export orders for finance',
  hostId: 'local',
  folder: 'export',
  folderWorkspaceId: 'export-home',
  revision: 1,
  createdAt: 1,
  projectId: repo.id,
  conversationKind: 'task',
  members: [{ botId: bot.id, sessionId: 'architect-in-export' }],
  replyMode: { kind: 'bot', botId: bot.id },
  latest: { at: 5, authorName: 'Architect', text: 'The CSV header matches the ledger.' }
}
const rooms: BotGroup[] = [
  task,
  {
    ...task,
    id: 'audit',
    name: 'Architect',
    conversationKind: 'direct',
    latest: { at: 3, authorName: null, text: 'Review the release checklist.' }
  },
  { ...task, id: 'completed', name: 'Backfill June orders', archived: true }
]
export const projectList = defineFixture({
  width: 320,
  store: { repos: [repo], activeRepoId: repo.id },
  setup() {
    stubBots([bot], undefined, { results: { 'bots.groups.list': { groups: rooms } } })
    publishBotGroups(rooms)
  },
  render: () => <SidebarProjectChats />
})
