import { defineFixture } from '../../component-fixtures/component-fixture'
import type { NeedsYouHostStatus, NeedsYouItem } from '../../../../shared/bots/needs-you-feed'
import type { VoiceHotwordMember } from '../../../../shared/bots/voice-hotwords'
import { NeedsYouInboxView } from './NeedsYouInboxView'
import { VoiceCommandComposer } from './VoiceCommandComposer'

const BASE_TIME = Date.UTC(2026, 11, 13, 14, 30)

const FIXTURE_HOSTS: readonly NeedsYouHostStatus[] = [
  {
    hostId: 'local',
    hostLabel: 'This computer',
    state: 'online',
    readOnly: false,
    syncedAt: BASE_TIME
  },
  {
    hostId: 'ssh:build-01',
    hostLabel: 'build-01.internal',
    state: 'offline',
    readOnly: true,
    badge: 'Host offline · view only',
    lastSyncedAt: BASE_TIME - 420_000
  }
]

const FIXTURE_NEEDS_YOU_ITEMS: readonly NeedsYouItem[] = [
  {
    id: 'local:room-orders:clarification-or-approval:msg-1',
    hostId: 'local',
    projectId: 'orders-api',
    projectName: 'Orders API',
    groupId: 'room-orders',
    groupName: 'CSV order export',
    kind: 'clarification-or-approval',
    priority: 1,
    title: 'Confirm rounding policy for multi-currency VAT totals',
    summary:
      'Builder paused before writing src/export/vat-totals.ts.\n\nShould per-line VAT round half-even before summing, or sum exact minor units and round once per invoice?',
    actorName: 'Builder',
    sourceMessageId: 'msg-1',
    promptKind: 'question',
    createdAt: BASE_TIME - 180_000
  },
  {
    id: 'local:room-billing:agenda-draft:plan-2',
    hostId: 'local',
    projectId: 'billing-ledger',
    projectName: 'Billing Ledger',
    groupId: 'room-billing',
    groupName: 'Ledger idempotency audit',
    kind: 'agenda-draft',
    priority: 2,
    title: '3-stage agenda ready for dispatch',
    summary:
      'Stage 1: Architect maps double-entry replay invariants.\nStage 2: Builder patches sqlite-ledger-tx.ts with deterministic idempotency keys.\nStage 3: Reviewer runs tc:node + concurrency stress gate.',
    actorName: 'Architect',
    sourceMessageId: 'msg-2',
    planId: 'plan-2',
    createdAt: BASE_TIME - 360_000
  },
  {
    id: 'ssh:build-01:room-mobile:decision-required:msg-3',
    hostId: 'ssh:build-01',
    projectId: 'mobile-shell',
    projectName: 'Mobile Shell',
    groupId: 'room-mobile',
    groupName: 'Paired transport reconnect',
    kind: 'decision-required',
    priority: 3,
    title: 'Adversarial review flagged retry backoff race',
    summary:
      'Cross-model reviewer reported 1 blocking finding on reconnect-queue.ts after 2 automated repair attempts. Decide whether to accept manual patch or narrow retry scope.',
    actorName: 'Security Reviewer',
    sourceMessageId: 'msg-3',
    bundleId: 'bundle-mobile-9',
    readOnly: true,
    offlineBadge: 'Host offline · view only',
    createdAt: BASE_TIME - 540_000
  },
  {
    id: 'local:room-orders:evidence-ready:bundle-4',
    hostId: 'local',
    projectId: 'orders-api',
    projectName: 'Orders API',
    groupId: 'room-orders',
    groupName: 'CSV order export',
    kind: 'evidence-ready',
    priority: 4,
    title: '30s evidence bundle passed 3/3 verification gates',
    summary:
      '5 files (+184 -32) on feat/order-export · commit 425162b.\nAll required checks passed (tc:node, oxlint, vitest) with cross-model reviewer approval.',
    actorName: 'Reviewer',
    sourceMessageId: 'msg-4',
    bundleId: 'bundle-orders-4',
    createdAt: BASE_TIME - 720_000
  }
]

const FIXTURE_VOICE_MEMBERS: readonly VoiceHotwordMember[] = [
  { botId: 'bot-qinghe', name: '青禾', aliases: ['清河', 'Qinghe'] },
  { botId: 'bot-achuan', name: '阿川', aliases: ['阿穿', 'Achuan'] },
  { botId: 'bot-sage', name: 'Sage', aliases: ['架构师'] }
]

const FIXTURE_FILE_HINTS: readonly string[] = [
  'src/main/bots/project-agenda.ts',
  'src/shared/bots/needs-you-feed.ts',
  'src/shared/bots/voice-hotwords.ts'
]

const NOOP = () => {}

export const needsYouInboxDesktop = defineFixture({
  width: 1120,
  render: () => (
    <div
      data-messenger-shell=""
      className="flex h-[560px] overflow-hidden rounded-xl border border-border bg-background"
    >
      <NeedsYouInboxView
        items={FIXTURE_NEEDS_YOU_ITEMS}
        hosts={FIXTURE_HOSTS}
        enableKeyboardShortcuts={false}
        onConfirmAgenda={NOOP}
        onAnswerClarification={NOOP}
        onOpenEvidence={NOOP}
        onJumpToRoom={NOOP}
      />
    </div>
  )
})

export const needsYouInboxOfflineDetail = defineFixture({
  width: 1080,
  render: () => (
    <div
      data-messenger-shell=""
      className="flex h-[520px] overflow-hidden rounded-xl border border-border bg-background"
    >
      <NeedsYouInboxView
        items={FIXTURE_NEEDS_YOU_ITEMS}
        hosts={FIXTURE_HOSTS}
        initialSelectedId="ssh:build-01:room-mobile:decision-required:msg-3"
        enableKeyboardShortcuts={false}
        onConfirmAgenda={NOOP}
        onAnswerClarification={NOOP}
        onOpenEvidence={NOOP}
        onJumpToRoom={NOOP}
      />
    </div>
  )
})

export const needsYouInboxNarrow = defineFixture({
  width: 420,
  render: () => (
    <div
      data-messenger-shell=""
      className="flex h-[680px] overflow-hidden rounded-xl border border-border bg-background"
    >
      <NeedsYouInboxView
        items={FIXTURE_NEEDS_YOU_ITEMS}
        hosts={FIXTURE_HOSTS}
        enableKeyboardShortcuts={false}
        onConfirmAgenda={NOOP}
        onAnswerClarification={NOOP}
        onOpenEvidence={NOOP}
        onJumpToRoom={NOOP}
      />
    </div>
  )
})

export const needsYouInboxEmpty = defineFixture({
  width: 720,
  render: () => (
    <div
      data-messenger-shell=""
      className="flex h-[320px] overflow-hidden rounded-xl border border-border bg-background"
    >
      <NeedsYouInboxView items={[]} hosts={[FIXTURE_HOSTS[0]]} enableKeyboardShortcuts={false} />
    </div>
  )
})

export const voiceCommandComposerStates = defineFixture({
  width: 720,
  render: () => (
    <div
      data-messenger-shell=""
      className="space-y-5 rounded-xl border border-border bg-background p-5 text-foreground"
    >
      <div className="space-y-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Idle · Push-to-Talk Ready
        </p>
        <VoiceCommandComposer
          members={FIXTURE_VOICE_MEMBERS}
          projectFileHints={FIXTURE_FILE_HINTS}
          activeBranch="feat/needs-you-voice"
          onStartListening={NOOP}
          onStopListening={NOOP}
          onSubmitDraft={NOOP}
        />
      </div>

      <div className="space-y-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Listening · Local VAD Active
        </p>
        <VoiceCommandComposer
          members={FIXTURE_VOICE_MEMBERS}
          projectFileHints={FIXTURE_FILE_HINTS}
          activeBranch="feat/needs-you-voice"
          listening
          vadActive
          vadLevels={[0.32, 0.72, 0.94, 0.58, 0.88, 0.62, 0.28]}
          elapsedSeconds={4}
          partialTranscript="让青禾和阿川看一下 project-agenda 的门禁状态"
          onStartListening={NOOP}
          onStopListening={NOOP}
          onSubmitDraft={NOOP}
        />
      </div>

      <div className="space-y-2">
        <p className="text-2xs font-semibold uppercase tracking-wider text-muted-foreground">
          Draft Review · Resolved @Member Pills (Never Auto-Sends)
        </p>
        <VoiceCommandComposer
          members={FIXTURE_VOICE_MEMBERS}
          projectFileHints={FIXTURE_FILE_HINTS}
          activeBranch="feat/needs-you-voice"
          initialTranscript="请青禾和阿川看一下 `project-agenda.ts` 的门禁状态，确认后同步给 Sage"
          onStartListening={NOOP}
          onStopListening={NOOP}
          onSubmitDraft={NOOP}
        />
      </div>
    </div>
  )
})
