import { stampBotGroupHost } from '@/lib/bot-group-catalog-snapshot'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { ProjectChatHeader } from './ProjectChatHeader'

export const disconnected = defineFixture({
  width: 640,
  render: () => (
    <ProjectChatHeader
      group={stampBotGroupHost('runtime:office', {
        id: 'orders-export',
        name: 'Export orders for finance',
        projectId: 'orders',
        hostId: 'local',
        folder: 'room-home',
        folderWorkspaceId: 'orders-room',
        conversationKind: 'task',
        revision: 4,
        createdAt: 1,
        members: [],
        replyMode: { kind: 'mentions' },
        taskWorkspace: {
          kind: 'git',
          workspaceId: 'orders-tree',
          repoId: 'orders',
          hostId: 'local',
          path: '/projects/orders-export',
          branch: 'task/export-orders',
          baseCommit: '6b0e392'
        }
      })}
      offline
      onChange={() => {}}
    />
  )
})
