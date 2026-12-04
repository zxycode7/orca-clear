import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { ProjectChatMembersDialog } from './ProjectChatMembersDialog'

const bots = ['Planner', 'Architect', 'Developer'].map((name, index) =>
  makeTestBot({ id: name.toLowerCase(), name, folderWorkspaceId: `home-${index}` })
)

export const projectTask = defineFixture({
  width: 680,
  setup: () => stubBots(bots),
  render: () => (
    <div className="min-h-[600px]">
      <ProjectChatMembersDialog
        project={{ id: 'orders', hostId: 'local', name: 'Orders' }}
        kind="task"
        group={{
          id: 'export',
          name: 'Export orders for finance',
          hostId: 'local',
          folder: 'orders',
          folderWorkspaceId: 'room-home',
          revision: 1,
          createdAt: 1,
          projectId: 'orders',
          conversationKind: 'task',
          members: bots.map((bot) => ({ botId: bot.id, sessionId: `session-${bot.id}` })),
          replyMode: { kind: 'bot', botId: 'planner' }
        }}
        onClose={() => {}}
      />
    </div>
  )
})

export const createTask = defineFixture({
  width: 680,
  setup: () => stubBots(bots),
  render: () => (
    <div className="min-h-[600px]">
      <ProjectChatMembersDialog
        project={{ id: 'orders', hostId: 'local', name: 'Orders' }}
        kind="task"
        onClose={() => {}}
      />
    </div>
  )
})
