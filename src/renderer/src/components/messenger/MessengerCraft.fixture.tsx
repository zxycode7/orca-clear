import { FileCheck2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { DEFAULT_REPO_BADGE_COLOR } from '../../../../shared/repository/appearance/repo-badge-color'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { useProjectChatDirectory } from '@/lib/project-chat-directory'
import { ContactProfile } from './ContactDirectory'
import { ConversationList } from './ConversationList'
import { MessengerRail } from './MessengerRail'
import { ProjectEntry } from './ProjectEntry'
import { TechnicalMetaChip, formatMemberSignature } from './TechnicalMetaChip'

type Project = ReturnType<typeof useProjectChatDirectory>['projects'][number]

const FIXTURE_PROJECTS: readonly Project[] = [
  {
    id: 'orders',
    workspaceId: 'orders-main',
    hasGit: true,
    hostId: 'local',
    name: 'Orders API',
    icon: { type: 'letters', text: 'O' },
    color: DEFAULT_REPO_BADGE_COLOR,
    path: '~/work/acme/orders-api',
    key: 'local:orders'
  },
  {
    id: 'billing',
    workspaceId: 'billing-main',
    hasGit: true,
    hostId: 'ssh:build-01',
    name: 'Billing Ledger',
    icon: { type: 'letters', text: 'B' },
    color: DEFAULT_REPO_BADGE_COLOR,
    path: '/srv/repos/billing-ledger',
    key: 'ssh:build-01:billing'
  }
]

const FIXTURE_HOSTS = new Map<string, string>([
  ['local', 'This computer'],
  ['ssh:build-01', 'build-01.internal']
])

const FIXTURE_BOTS = [
  makeTestBot({
    id: 'architect',
    name: 'Architect',
    agent: 'claude',
    launch: { model: 'claude-opus-4-1' },
    folderWorkspaceId: 'home-architect'
  }),
  makeTestBot({
    id: 'builder',
    name: 'Builder',
    agent: 'codex',
    launch: { model: 'o3' },
    folderWorkspaceId: 'home-builder'
  }),
  makeTestBot({
    id: 'reviewer',
    name: 'Reviewer',
    agent: 'claude',
    launch: { model: 'claude-sonnet-4' },
    folderWorkspaceId: 'home-reviewer'
  })
]

const FIXTURE_PURPOSES: Record<string, string> = {
  architect: 'Reviews module boundaries, API contracts, and migration safety.',
  builder: 'Implements scoped changes and runs verification gates before handoff.',
  reviewer: 'Audits diffs for regressions, edge cases, and missing checks.'
}

const NOW = Date.UTC(2026, 11, 13, 14, 30)

const FIXTURE_ROOMS: readonly BotGroup[] = [
  {
    id: 'room-export',
    name: 'Finance order export',
    hostId: 'local',
    folder: 'orders',
    folderWorkspaceId: 'room-export-ws',
    revision: 3,
    createdAt: NOW - 3_600_000,
    projectId: 'orders',
    conversationKind: 'task',
    members: FIXTURE_BOTS.map((bot) => ({ botId: bot.id, sessionId: `session-${bot.id}` })),
    replyMode: { kind: 'bot', botId: 'architect' },
    latest: {
      at: NOW - 120_000,
      authorName: 'Builder',
      text: 'Verified CSV streaming exporter across 3/3 gates.'
    }
  },
  {
    id: 'room-direct-builder',
    name: 'Builder',
    hostId: 'local',
    folder: 'orders',
    folderWorkspaceId: 'room-direct-ws',
    revision: 1,
    createdAt: NOW - 7_200_000,
    projectId: 'orders',
    conversationKind: 'direct',
    members: [{ botId: 'builder', sessionId: 'session-direct-builder' }],
    replyMode: { kind: 'bot', botId: 'builder' },
    latest: {
      at: NOW - 900_000,
      authorName: null,
      text: 'Ready to inspect the schema migration diff.'
    }
  }
]

const NOOP = () => {}

export const technicalMetaChips = defineFixture({
  width: 720,
  render: () => (
    <div
      data-messenger-shell=""
      className="space-y-5 rounded-xl border border-border bg-background p-5 text-foreground"
    >
      <div className="space-y-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Technical Metadata Chips
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <TechnicalMetaChip
            kind="commit"
            value="425162b8c9d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8"
            detail="425162b8c9d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8"
          />
          <TechnicalMetaChip kind="branch" value="feat/order-export" />
          <TechnicalMetaChip
            kind="branch"
            value="task-a9e4fb7c-7056-4c3d-85dd-4e1333376799"
            detail="task-a9e4fb7c-7056-4c3d-85dd-4e1333376799 · ~/work/acme/orders-api"
          />
          <TechnicalMetaChip kind="duration" value="142 ms" durationMs={142} signal="pass" />
          <TechnicalMetaChip kind="duration" value="1.42 s" durationMs={1420} signal="attention" />
          <TechnicalMetaChip kind="duration" value="3.80 s" durationMs={3800} signal="block" />
          <TechnicalMetaChip
            kind="signature"
            value={formatMemberSignature({
              agent: 'Claude',
              model: 'Opus',
              access: 'Read-Only'
            })}
          />
        </div>
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Monochrome Primary Actions & Delivery Surface
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="messenger-primary" size="sm">
            Confirm & Dispatch
          </Button>
          <Button variant="outline" size="sm">
            Inspect Diff
          </Button>
          <Button variant="ghost-muted" size="sm">
            Cancel
          </Button>
        </div>
        <div className="pt-2">
          <div className="room-delivery ml-0 max-w-full">
            <span className="room-delivery-icon">
              <FileCheck2 aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium text-foreground">
                Export orders CSV stream
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <TechnicalMetaChip kind="commit" value="425162b8c9d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8" />
                <TechnicalMetaChip kind="duration" value="142 ms" durationMs={142} signal="pass" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
})

export const projectEntryDesktop = defineFixture({
  width: 960,
  render: () => (
    <div
      data-messenger-shell=""
      className="@container/messenger flex h-[520px] overflow-hidden rounded-xl border border-border"
    >
      <ProjectEntry
        projects={FIXTURE_PROJECTS}
        hosts={FIXTURE_HOSTS}
        adding={false}
        onChoose={NOOP}
        onAdd={NOOP}
        onBack={NOOP}
      />
    </div>
  )
})

export const projectEntryNarrow = defineFixture({
  width: 390,
  render: () => (
    <div
      data-messenger-shell=""
      className="@container/messenger flex h-[540px] overflow-hidden rounded-xl border border-border"
    >
      <ProjectEntry
        projects={FIXTURE_PROJECTS}
        hosts={FIXTURE_HOSTS}
        adding={false}
        onChoose={NOOP}
        onAdd={NOOP}
        onBack={NOOP}
      />
    </div>
  )
})

export const messengerRailAndList = defineFixture({
  width: 440,
  setup: () => stubBots(FIXTURE_BOTS, FIXTURE_PURPOSES),
  render: () => (
    <div
      data-messenger-shell=""
      data-messenger=""
      className="@container/messenger flex h-[520px] overflow-hidden rounded-xl border border-border"
    >
      <MessengerRail
        project={FIXTURE_PROJECTS[0]}
        section="messages"
        onChange={NOOP}
        onProjects={NOOP}
      />
      <section
        data-messenger-directory=""
        className="messenger-list-column flex min-w-0 flex-1 flex-col gap-3 pt-4"
      >
        <ConversationList
          rooms={FIXTURE_ROOMS}
          bots={FIXTURE_BOTS}
          activeId="room-export"
          onOpen={NOOP}
        />
      </section>
    </div>
  )
})

export const contactProfile = defineFixture({
  width: 720,
  setup: () => stubBots(FIXTURE_BOTS, FIXTURE_PURPOSES),
  render: () => (
    <div
      data-messenger-shell=""
      data-messenger=""
      className="flex h-[540px] overflow-hidden rounded-xl border border-border"
    >
      <ContactProfile
        bot={FIXTURE_BOTS[0]}
        busy={false}
        canMessage
        onMessage={NOOP}
        rooms={FIXTURE_ROOMS}
        contacts={FIXTURE_BOTS}
        onRoom={NOOP}
      />
    </div>
  )
})
