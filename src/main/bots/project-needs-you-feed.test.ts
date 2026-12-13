import { describe, expect, it } from 'vitest'
import type { EvidenceBundle } from '../../shared/bots/evidence-bundle'
import {
  buildNeedsYouItemId,
  DEFAULT_OFFLINE_HOST_BADGE,
  NeedsYouFeedResponseSchema
} from '../../shared/bots/needs-you-feed'
import type { ProjectAgenda } from '../../shared/bots/project-agenda'
import { createBotsNeedsYouRpcMethods } from '../runtime/rpc/methods/bots-needs-you-methods'
import {
  collectProjectNeedsYouItems,
  mergeMultiHostNeedsYouFeeds,
  type ProjectNeedsYouGroupInput
} from './project-needs-you-feed'

function makeAgenda(overrides: Partial<ProjectAgenda> = {}): ProjectAgenda {
  return {
    title: 'Checkout refactor',
    lead: { id: 'bot-lead', name: 'Architect', session: 'sess-lead' },
    phase: 'draft',
    round: 0,
    items: [
      {
        id: 'item-1',
        owner: { id: 'bot-dev', name: 'Builder', session: 'sess-dev' },
        task: 'Implement checkout reducer',
        accept: 'Unit tests pass'
      }
    ],
    ...overrides
  }
}

function makeEvidenceBundle(overrides: Partial<EvidenceBundle> = {}): EvidenceBundle {
  return {
    bundleId: 'ev-100',
    groupId: 'grp-alpha',
    planId: 'plan-delivered',
    sourceMessageId: 'msg-delivery-1',
    generatedAt: 4_000,
    workspaceKind: 'git',
    commitSha: '425162b901234567890123456789012345678901',
    branch: 'task/checkout',
    verdict: 'ready-to-accept',
    changeStats: { filesChanged: 3, additions: 42, deletions: 11 },
    riskSpotlight: [],
    gateMatrix: [
      {
        itemNumber: 1,
        gateId: 'typecheck',
        gateLabel: 'Typecheck',
        required: true,
        status: 'passed',
        exitCode: 0,
        durationMs: 142
      }
    ],
    visualProofs: [],
    ...overrides
  }
}

const GROUPS: ProjectNeedsYouGroupInput[] = [
  { id: 'grp-alpha', name: 'Checkout Room', projectId: 'proj-a' },
  { id: 'grp-beta', name: 'Billing Room', projectId: 'proj-b' },
  { id: 'grp-gamma', name: 'Chat Only Room', projectId: 'proj-c' },
  { id: 'grp-archived', name: 'Old Archived Room', projectId: 'proj-a', archived: true },
  { id: 'grp-non-project', name: 'Casual Bot Group' }
]

const PROJECTS = {
  'proj-a': 'Alpha Commerce',
  'proj-b': 'Beta Billing',
  'proj-c': 'Gamma Docs'
}

describe('collectProjectNeedsYouItems', () => {
  it('projects all 4 high-value kinds accurately and strictly excludes ordinary unread messages, archived rooms, and non-project groups', () => {
    const items = collectProjectNeedsYouItems({
      hostId: 'local',
      groups: GROUPS,
      projects: PROJECTS,
      prompts: [
        {
          itemId: 'prompt-1',
          kind: 'question',
          resolutionState: 'pending',
          sessionId: 'sess-run-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'msg-run-1',
          actorName: 'Builder',
          title: 'Confirm Stripe webhook secret source',
          summary: 'Should local tests read STRIPE_WEBHOOK_SECRET from .env.test?',
          createdAt: 5_000
        },
        {
          itemId: 'prompt-archived',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 'sess-archived',
          groupId: 'grp-archived',
          sourceMessageId: 'msg-archived-1',
          title: 'Run db migration',
          createdAt: 1_000
        },
        {
          itemId: 'prompt-non-project',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 'sess-casual',
          groupId: 'grp-non-project',
          sourceMessageId: 'msg-casual-1',
          title: 'Casual approval',
          createdAt: 1_000
        }
      ],
      agendas: [
        {
          planId: 'plan-draft-1',
          groupId: 'grp-beta',
          sourceMessageId: 'msg-plan-draft-1',
          createdAt: 2_000,
          agenda: makeAgenda({ title: 'Invoice PDF export', phase: 'draft' })
        },
        {
          planId: 'plan-decision-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'msg-plan-decision-1',
          createdAt: 3_000,
          agenda: makeAgenda({
            title: 'Payment retries',
            phase: 'decision',
            decisionReason: 'gate-failed',
            items: [
              {
                id: 'item-1',
                owner: { id: 'bot-dev', name: 'Builder', session: 'sess-dev' },
                task: 'Fix retry backoff',
                accept: 'Vitest passes',
                failed: true,
                gateState: 'failed'
              }
            ]
          })
        },
        {
          planId: 'plan-working',
          groupId: 'grp-gamma',
          sourceMessageId: 'msg-plan-working',
          createdAt: 1_500,
          agenda: makeAgenda({ title: 'Active work', phase: 'working' })
        },
        {
          planId: 'plan-delivered',
          groupId: 'grp-gamma',
          sourceMessageId: 'msg-plan-delivered',
          createdAt: 1_600,
          agenda: makeAgenda({ title: 'Finished work', phase: 'delivered' })
        }
      ],
      evidenceBundles: [
        {
          bundle: makeEvidenceBundle({
            bundleId: 'ev-ready-1',
            groupId: 'grp-beta',
            generatedAt: 1_000
          }),
          groupId: 'grp-beta',
          actorName: 'Architect'
        },
        {
          bundle: makeEvidenceBundle({
            bundleId: 'ev-blocked-1',
            groupId: 'grp-alpha',
            planId: 'plan-blocked',
            verdict: 'blocked',
            generatedAt: 900
          }),
          groupId: 'grp-alpha'
        }
      ],
      messages: [
        {
          id: 'msg-unread-chat-1',
          groupId: 'grp-gamma',
          text: 'Hey team, just checking in on docs formatting!',
          createdAt: 100,
          unread: true
        },
        {
          id: 'msg-unread-chat-2',
          groupId: 'grp-alpha',
          text: 'Looks good, continuing with refactor.',
          createdAt: 200,
          unread: true
        }
      ]
    })

    expect(items.map((item) => [item.kind, item.priority, item.groupId])).toEqual([
      ['clarification-or-approval', 1, 'grp-alpha'],
      ['agenda-draft', 2, 'grp-beta'],
      ['decision-required', 3, 'grp-alpha'],
      ['evidence-ready', 4, 'grp-beta']
    ])

    expect(items[0]).toMatchObject({
      id: buildNeedsYouItemId({
        hostId: 'local',
        groupId: 'grp-alpha',
        kind: 'clarification-or-approval',
        sourceId: 'prompt-1'
      }),
      projectId: 'proj-a',
      projectName: 'Alpha Commerce',
      promptKind: 'question',
      sessionId: 'sess-run-1',
      promptItemId: 'prompt-1'
    })
    expect(items[1]).toMatchObject({
      id: buildNeedsYouItemId({
        hostId: 'local',
        groupId: 'grp-beta',
        kind: 'agenda-draft',
        sourceId: 'plan-draft-1'
      }),
      planId: 'plan-draft-1',
      projectName: 'Beta Billing'
    })
    expect(items[2]).toMatchObject({
      id: buildNeedsYouItemId({
        hostId: 'local',
        groupId: 'grp-alpha',
        kind: 'decision-required',
        sourceId: 'plan-decision-1'
      }),
      planId: 'plan-decision-1'
    })
    expect(items[3]).toMatchObject({
      id: buildNeedsYouItemId({
        hostId: 'local',
        groupId: 'grp-beta',
        kind: 'evidence-ready',
        sourceId: 'ev-ready-1'
      }),
      bundleId: 'ev-ready-1'
    })
    expect(items.some((item) => item.groupId === 'grp-gamma')).toBe(false)
    expect(items.some((item) => item.groupId === 'grp-archived')).toBe(false)
    expect(items.some((item) => item.groupId === 'grp-non-project')).toBe(false)
    expect(items.some((item) => item.bundleId === 'ev-blocked-1')).toBe(false)
  })

  it('drops resolved, cancelled, approved, or accepted items immediately and keeps only the latest unaccepted evidence bundle per plan', () => {
    const before = collectProjectNeedsYouItems({
      hostId: 'local',
      groups: GROUPS,
      projects: PROJECTS,
      prompts: [
        {
          itemId: 'p-1',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 's-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-1',
          title: 'Run shell command',
          createdAt: 100
        }
      ],
      agendas: [
        {
          planId: 'plan-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-plan-1',
          createdAt: 200,
          agenda: makeAgenda({ phase: 'draft' })
        },
        {
          planId: 'plan-amend',
          groupId: 'grp-beta',
          sourceMessageId: 'm-plan-amend',
          createdAt: 250,
          agenda: makeAgenda({
            phase: 'working',
            pendingAmendment: {
              id: 'amend-1',
              proposedBy: { id: 'bot-lead', name: 'Architect', session: 'sess-lead' },
              proposedAt: 255,
              reason: 'Add schema migration check',
              requiresApproval: true,
              status: 'pending',
              addItems: [],
              updateItems: []
            }
          })
        }
      ],
      evidenceBundles: [
        {
          bundle: makeEvidenceBundle({
            bundleId: 'ev-old',
            planId: 'plan-ship',
            generatedAt: 300
          }),
          groupId: 'grp-alpha'
        },
        {
          bundle: makeEvidenceBundle({
            bundleId: 'ev-new',
            planId: 'plan-ship',
            generatedAt: 400
          }),
          groupId: 'grp-alpha'
        }
      ]
    })

    expect(before.map((item) => item.id)).toEqual([
      'local:grp-alpha:clarification-or-approval:p-1',
      'local:grp-alpha:agenda-draft:plan-1',
      'local:grp-beta:decision-required:plan-amend',
      'local:grp-alpha:evidence-ready:ev-new'
    ])

    const afterSettled = collectProjectNeedsYouItems({
      hostId: 'local',
      groups: GROUPS,
      projects: PROJECTS,
      prompts: [
        {
          itemId: 'p-1',
          kind: 'approval',
          resolutionState: 'resolved',
          sessionId: 's-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-1',
          title: 'Run shell command',
          createdAt: 100
        },
        {
          itemId: 'p-dead',
          kind: 'question',
          resolutionState: 'pending',
          actionable: false,
          sessionId: 's-dead',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-dead',
          title: 'Stale prompt from exited process',
          createdAt: 101
        }
      ],
      agendas: [
        {
          planId: 'plan-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-plan-1',
          createdAt: 200,
          agenda: makeAgenda({ phase: 'working' })
        },
        {
          planId: 'plan-amend',
          groupId: 'grp-beta',
          sourceMessageId: 'm-plan-amend',
          createdAt: 250,
          agenda: makeAgenda({
            phase: 'working',
            pendingAmendment: {
              id: 'amend-1',
              proposedBy: { id: 'bot-lead', name: 'Architect', session: 'sess-lead' },
              proposedAt: 255,
              reason: 'Add schema migration check',
              requiresApproval: true,
              status: 'approved',
              addItems: [],
              updateItems: []
            }
          })
        }
      ],
      evidenceBundles: [
        {
          bundle: makeEvidenceBundle({
            bundleId: 'ev-new',
            planId: 'plan-ship',
            generatedAt: 400
          }),
          groupId: 'grp-alpha',
          accepted: true
        }
      ]
    })

    expect(afterSettled).toEqual([])
  })

  it('orders items deterministically by (priority ASC, createdAt ASC, id ASC)', () => {
    const items = collectProjectNeedsYouItems({
      hostId: 'local',
      groups: GROUPS,
      projects: PROJECTS,
      prompts: [
        {
          itemId: 'p-b',
          kind: 'question',
          resolutionState: 'pending',
          sessionId: 's-1',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-1',
          title: 'Second lexicographically at t=500',
          createdAt: 500
        },
        {
          itemId: 'p-a',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 's-2',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-2',
          title: 'First lexicographically at t=500',
          createdAt: 500
        },
        {
          itemId: 'p-earliest',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 's-3',
          groupId: 'grp-beta',
          sourceMessageId: 'm-3',
          title: 'Earliest prompt at t=300',
          createdAt: 300
        }
      ],
      agendas: [
        {
          planId: 'plan-late',
          groupId: 'grp-beta',
          sourceMessageId: 'm-late',
          createdAt: 100,
          agenda: makeAgenda({ phase: 'decision', decisionReason: 'budget-exceeded' })
        },
        {
          planId: 'plan-draft',
          groupId: 'grp-alpha',
          sourceMessageId: 'm-draft',
          createdAt: 9_999,
          agenda: makeAgenda({ phase: 'draft' })
        }
      ]
    })

    expect(items.map((item) => item.id)).toEqual([
      'local:grp-beta:clarification-or-approval:p-earliest',
      'local:grp-alpha:clarification-or-approval:p-a',
      'local:grp-alpha:clarification-or-approval:p-b',
      'local:grp-alpha:agenda-draft:plan-draft',
      'local:grp-beta:decision-required:plan-late'
    ])
  })
})

describe('mergeMultiHostNeedsYouFeeds', () => {
  it('merges online and offline hosts while preserving offline read-only badges and atomically replacing on reconnect', () => {
    const localItems = collectProjectNeedsYouItems({
      hostId: 'local',
      groups: [GROUPS[0]],
      projects: PROJECTS,
      agendas: [
        {
          planId: 'plan-local',
          groupId: 'grp-alpha',
          sourceMessageId: 'msg-local',
          createdAt: 2_000,
          agenda: makeAgenda({ phase: 'draft' })
        }
      ]
    })

    const sshItems = collectProjectNeedsYouItems({
      hostId: 'ssh:prod-box',
      groups: [GROUPS[1]],
      projects: PROJECTS,
      prompts: [
        {
          itemId: 'prompt-ssh',
          kind: 'approval',
          resolutionState: 'pending',
          sessionId: 'sess-ssh',
          groupId: 'grp-beta',
          sourceMessageId: 'msg-ssh',
          title: 'Approve deploy check',
          createdAt: 1_500
        }
      ]
    })

    const mergedWithOffline = mergeMultiHostNeedsYouFeeds(
      [
        {
          hostId: 'ssh:prod-box',
          hostLabel: 'prod-box',
          state: 'offline',
          lastKnownItems: sshItems,
          lastSyncedAt: 1_600
        },
        {
          hostId: 'local',
          hostLabel: 'MacBook Pro',
          state: 'online',
          items: localItems,
          syncedAt: 2_500
        }
      ],
      { generatedAt: 3_000 }
    )

    expect(() => NeedsYouFeedResponseSchema.parse(mergedWithOffline)).not.toThrow()
    expect(mergedWithOffline.totalCount).toBe(2)
    expect(mergedWithOffline.countsByKind).toEqual({
      'clarification-or-approval': 1,
      'agenda-draft': 1,
      'decision-required': 0,
      'evidence-ready': 0
    })
    expect(mergedWithOffline.hosts).toEqual([
      {
        hostId: 'local',
        hostLabel: 'MacBook Pro',
        state: 'online',
        readOnly: false,
        syncedAt: 2_500
      },
      {
        hostId: 'ssh:prod-box',
        hostLabel: 'prod-box',
        state: 'offline',
        readOnly: true,
        badge: DEFAULT_OFFLINE_HOST_BADGE,
        lastSyncedAt: 1_600
      }
    ])
    expect(mergedWithOffline.items[0]).toMatchObject({
      id: 'ssh:prod-box:grp-beta:clarification-or-approval:prompt-ssh',
      priority: 1,
      readOnly: true,
      offlineBadge: DEFAULT_OFFLINE_HOST_BADGE
    })
    expect(mergedWithOffline.items[1].readOnly).toBeUndefined()

    // Reconnecting prod-box atomically replaces the offline snapshot and clears read-only badges.
    const reconnected = mergeMultiHostNeedsYouFeeds(
      [
        {
          hostId: 'ssh:prod-box',
          hostLabel: 'prod-box',
          state: 'offline',
          lastKnownItems: mergedWithOffline.items.filter((item) => item.hostId === 'ssh:prod-box'),
          lastSyncedAt: 1_600
        },
        {
          hostId: 'ssh:prod-box',
          hostLabel: 'prod-box',
          state: 'online',
          items: sshItems,
          syncedAt: 4_000
        }
      ],
      { generatedAt: 4_000 }
    )

    expect(reconnected.hosts).toEqual([
      {
        hostId: 'ssh:prod-box',
        hostLabel: 'prod-box',
        state: 'online',
        readOnly: false,
        syncedAt: 4_000
      }
    ])
    expect(reconnected.items).toHaveLength(1)
    expect(reconnected.items[0].readOnly).toBeUndefined()
    expect(reconnected.items[0].offlineBadge).toBeUndefined()
  })
})

describe('createBotsNeedsYouRpcMethods', () => {
  it('exposes bots.groups.needsYou.list, enforces owner access, and handles disabled bots cleanly', async () => {
    const [method] = createBotsNeedsYouRpcMethods({
      hostId: 'local',
      hostLabel: 'Workstation',
      collectFeed: async () =>
        mergeMultiHostNeedsYouFeeds(
          [{ hostId: 'local', hostLabel: 'Workstation', state: 'online', items: [], syncedAt: 10 }],
          { generatedAt: 10 }
        )
    })

    expect(method.name).toBe('bots.groups.needsYou.list')

    const botContext = {
      caller: { kind: 'local-cli' as const },
      runtime: { bots: { enabled: () => true } }
    }
    await expect(method.handler({}, botContext as never)).rejects.toThrow(/human owner/i)

    const disabledContext = {
      caller: { kind: 'desktop' as const },
      runtime: { bots: { enabled: () => false }, readMachineName: () => 'Workstation' }
    }
    const disabledResult = await method.handler({}, disabledContext as never)
    expect(NeedsYouFeedResponseSchema.parse(disabledResult).items).toEqual([])
    expect(disabledResult.hosts[0]).toMatchObject({
      hostId: 'local',
      state: 'online',
      readOnly: false
    })

    const enabledContext = {
      caller: { kind: 'paired-device' as const, agent: false },
      runtime: { bots: { enabled: () => true }, readMachineName: () => 'Workstation' }
    }
    const enabledResult = await method.handler({ projectId: 'proj-a' }, enabledContext as never)
    expect(NeedsYouFeedResponseSchema.parse(enabledResult).totalCount).toBe(0)
  })
})
