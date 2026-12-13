import { defineFixture } from '../../component-fixtures/component-fixture'
import type {
  LocalAgentProbeResponse,
  LocalAgentProbeResult
} from '../../../../shared/bots/local-agent-probe'
import ContactRoleEditor from './ContactRoleEditor'
import { ConversationPane } from './ConversationPane'
import { LocalAgentHealthBanner } from './LocalAgentHealthBanner'
import { TeamPresetPickerDialog } from './TeamPresetPickerDialog'

const PROBED_AT = Date.UTC(2026, 11, 13, 14, 30)

const HETEROGENEOUS_PROBES: LocalAgentProbeResult[] = [
  {
    agent: 'claude',
    displayName: 'Claude Code',
    hostId: 'local',
    status: 'ready',
    binaryPath: '/usr/local/bin/claude',
    version: '1.0.48',
    authSummary: 'Logged in (local CLI)',
    loginCommand: 'claude login',
    installHint: 'npm install -g @anthropic-ai/claude-code',
    models: [
      { id: 'claude-opus-4-1', label: 'Claude Opus 4.1', supportsReasoningEffort: true },
      { id: 'claude-sonnet-4', label: 'Claude Sonnet 4', supportsReasoningEffort: true }
    ],
    capabilityTags: ['reasoning', 'coding', 'multimodal'],
    probedAt: PROBED_AT
  },
  {
    agent: 'codex',
    displayName: 'Codex',
    hostId: 'local',
    status: 'ready',
    binaryPath: '/opt/homebrew/bin/codex',
    version: '0.32.1',
    authSummary: 'Logged in (~/.codex/auth.json)',
    loginCommand: 'codex login',
    installHint: 'npm install -g @openai/codex',
    models: [{ id: 'gpt-5-codex', label: 'GPT-5 Codex', supportsReasoningEffort: true }],
    capabilityTags: ['coding', 'reasoning'],
    probedAt: PROBED_AT
  },
  {
    agent: 'cursor',
    displayName: 'Cursor CLI',
    hostId: 'local',
    status: 'needs-auth',
    binaryPath: '/usr/local/bin/cursor-agent',
    authSummary: 'Run `cursor-agent login`',
    loginCommand: 'cursor-agent login',
    installHint: 'curl https://cursor.com/install -fsS | bash',
    models: [],
    capabilityTags: ['coding', 'fast'],
    probedAt: PROBED_AT
  },
  {
    agent: 'opencode',
    displayName: 'OpenCode',
    hostId: 'local',
    status: 'missing',
    authSummary: 'Not installed',
    loginCommand: 'opencode auth login',
    installHint: 'curl -fsSL https://opencode.ai/install | bash',
    models: [],
    capabilityTags: ['coding', 'fast', 'local-offline'],
    probedAt: PROBED_AT
  },
  {
    agent: 'kimi',
    displayName: 'Kimi CLI',
    hostId: 'local',
    status: 'missing',
    authSummary: 'Not installed',
    loginCommand: 'kimi login',
    installHint: 'uv tool install kimi-cli',
    models: [],
    capabilityTags: ['reasoning', 'coding', 'fast'],
    probedAt: PROBED_AT
  }
]

const SINGLE_AGENT_PROBES: LocalAgentProbeResult[] = [
  HETEROGENEOUS_PROBES[0],
  { ...HETEROGENEOUS_PROBES[1], status: 'needs-auth', authSummary: 'Run `codex login`' },
  HETEROGENEOUS_PROBES[3]
]

const EMPTY_PROBES: LocalAgentProbeResult[] = [
  {
    ...HETEROGENEOUS_PROBES[0],
    status: 'missing',
    binaryPath: undefined,
    version: undefined,
    authSummary: 'Not installed'
  },
  {
    ...HETEROGENEOUS_PROBES[1],
    status: 'missing',
    binaryPath: undefined,
    version: undefined,
    authSummary: 'Not installed'
  }
]

const HETEROGENEOUS_RESPONSE: LocalAgentProbeResponse = {
  hostId: 'local',
  probedAt: PROBED_AT,
  cached: false,
  ttlMs: 60_000,
  results: HETEROGENEOUS_PROBES
}

const EMPTY_RESPONSE: LocalAgentProbeResponse = {
  hostId: 'local',
  probedAt: PROBED_AT,
  cached: false,
  ttlMs: 60_000,
  results: EMPTY_PROBES
}

const FIXTURE_PROJECT = {
  id: 'orders-api',
  name: 'Orders API',
  hostId: 'local' as const,
  workspaceId: 'orders-api-main'
}

const SAMPLE_ROLE_SOUL = [
  '# Security & Test Reviewer',
  '',
  'Independently reviews diffs read-only for security boundaries, concurrency races, and untested paths.',
  '',
  '## Specialties',
  '',
  '- Security boundary auditing',
  '- Concurrency & leak triage',
  '- Minimal counterexamples',
  '',
  '## Delivery Rules',
  '',
  '- Tag every finding with severity (Blocker/Warning), exact file/line anchor, and minimal fix.',
  '- Lead with conclusion and evidence; cite exact verification outputs.',
  '',
  '## Boundaries',
  '',
  '- Strictly read-only: report verifiable findings without mutating workspace files.',
  '- Stateless worker: never rely on or store cross-room Bot memory.',
  '',
  '## Access',
  '',
  '- Read-only review (no workspace writes)',
  '',
  '## Custom Escalation Checklist',
  '',
  '- Escalate any auth token parsing or shell escaping regression as a Blocker.'
].join('\n')

const NOOP = () => {}

export const localAgentHealthBanner = defineFixture({
  width: 720,
  render: () => (
    <div data-messenger-shell="" className="space-y-4 bg-background p-5 text-foreground">
      <LocalAgentHealthBanner
        hostId="local"
        workspaceId={FIXTURE_PROJECT.workspaceId}
        probe={HETEROGENEOUS_RESPONSE}
        onRefresh={NOOP}
        onRunLoginCommand={NOOP}
      />
      <LocalAgentHealthBanner hostId="local" probe={EMPTY_RESPONSE} onRefresh={NOOP} />
    </div>
  )
})

export const localAgentHealthBannerThemes = defineFixture({
  width: 960,
  render: () => (
    <div className="grid gap-4 p-4 sm:grid-cols-2">
      <div
        data-messenger-shell=""
        data-native-chat-scheme="light"
        className="rounded-xl border border-border bg-background p-4 text-foreground"
      >
        <p className="mb-2 font-mono text-2xs uppercase tracking-wider text-muted-foreground">
          Light
        </p>
        <LocalAgentHealthBanner
          hostId="local"
          workspaceId={FIXTURE_PROJECT.workspaceId}
          probe={HETEROGENEOUS_RESPONSE}
          onRefresh={NOOP}
          onRunLoginCommand={NOOP}
        />
      </div>
      <div
        data-messenger-shell=""
        data-native-chat-scheme="dark"
        className="dark rounded-xl border border-border bg-background p-4 text-foreground"
      >
        <p className="mb-2 font-mono text-2xs uppercase tracking-wider text-muted-foreground">
          Dark
        </p>
        <LocalAgentHealthBanner
          hostId="local"
          workspaceId={FIXTURE_PROJECT.workspaceId}
          probe={HETEROGENEOUS_RESPONSE}
          onRefresh={NOOP}
          onRunLoginCommand={NOOP}
        />
      </div>
    </div>
  )
})

export const teamPresetPickerHeterogeneous = defineFixture({
  width: 960,
  render: () => (
    <div data-messenger-shell="" className="h-[720px] bg-background">
      <TeamPresetPickerDialog
        open
        project={FIXTURE_PROJECT}
        probes={HETEROGENEOUS_PROBES}
        onRefreshProbes={NOOP}
        onOpenChange={NOOP}
        onSubmitPreset={async () => undefined}
      />
    </div>
  )
})

export const teamPresetPickerSingleFallback = defineFixture({
  width: 960,
  render: () => (
    <div data-messenger-shell="" className="h-[720px] bg-background">
      <TeamPresetPickerDialog
        open
        initialPresetId="solo-fullstack-blitz"
        project={FIXTURE_PROJECT}
        probes={SINGLE_AGENT_PROBES}
        onRefreshProbes={NOOP}
        onOpenChange={NOOP}
        onSubmitPreset={async () => undefined}
      />
    </div>
  )
})

export const contactRoleEditorDefaultScope = defineFixture({
  width: 720,
  render: () => (
    <div data-messenger-shell="" className="h-[740px] bg-background">
      <ContactRoleEditor
        name="Security & Test Reviewer"
        scope="default-template"
        initialSoul={SAMPLE_ROLE_SOUL}
        onClose={NOOP}
        onMore={NOOP}
        onSaveSoul={async () => true}
      />
    </div>
  )
})

export const contactRoleEditorRoomOverride = defineFixture({
  width: 720,
  render: () => (
    <div data-messenger-shell="" className="h-[820px] bg-background">
      <ContactRoleEditor
        name="Security & Test Reviewer"
        scope="room-override"
        initialSoul={SAMPLE_ROLE_SOUL}
        defaultRawOpen
        onClose={NOOP}
        onSaveSoul={async () => true}
      />
    </div>
  )
})

export const onboardingEmptyConversationPane = defineFixture({
  width: 840,
  render: () => (
    <div
      data-messenger-shell=""
      data-messenger=""
      className="@container/messenger flex h-[540px] overflow-hidden rounded-xl border border-border"
    >
      <ConversationPane
        section="messages"
        detail
        room={null}
        tab={null}
        supported
        sending={false}
        contacts={[]}
        rooms={[]}
        project={FIXTURE_PROJECT}
        initialProbe={HETEROGENEOUS_RESPONSE}
        onRoom={NOOP}
        onBack={NOOP}
        onMessage={NOOP}
        onCreate={NOOP}
      />
    </div>
  )
})
