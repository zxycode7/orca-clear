import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import type { BotGroup } from '../../shared/bots/bot-group'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { projectTaskHostHasWork } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { runtimeBotGroups } from './bot-group-runtime'
import { reconcileProjectTaskRuns } from './bot-task-run-recovery'
import { noteBotGroupMemberReply } from './bot-group-latest'

const { host } = vi.hoisted(() => ({ host: vi.fn() }))
vi.mock('./bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHostUnlessShuttingDown: host,
  requireStructuredHost: host
}))

it('hands off twice and resumes each direct parent without a client or a second workspace writer', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orca-handoff-'))
  const dbPath = join(directory, 'group.db')
  let db = new OrchestrationDb(dbPath)
  try {
    const bots = ['PM', 'Architect', 'Engineer'].map((name) => makeTestBot({ id: name, name }))
    const runtime = {
      showRepo: async () => ({ id: 'project', executionHostId: 'local', path: directory }),
      getOrchestrationDb: () => db,
      bots: { assertEnabled: () => {}, list: () => bots, enabled: () => true },
      notifyBotGroupsChanged: () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the real DB, roster, and notification sink are used; the provider host is external.
    const newService = () => ({ ...runtime }) as unknown as OrcaRuntimeService
    let service = newService()
    let groups = runtimeBotGroups(service)
    const group: BotGroup = {
      id: 'room',
      projectId: 'project',
      conversationKind: 'task',
      name: 'CSV',
      hostId: 'local',
      revision: 1,
      folder: 'home',
      folderWorkspaceId: 'home',
      createdAt: 1,
      taskWorkspace: {
        kind: 'git',
        workspaceId: 'workspace',
        repoId: 'project',
        hostId: 'local',
        baseCommit: 'abc',
        branch: 'csv',
        path: 'tree'
      },
      members: bots.map((bot) => ({
        botId: bot.id,
        sessionId: `bot-group-member-${bot.id}`,
        profile: { soul: bot.name, agent: 'codex', version: 1 }
      })),
      replyMode: { kind: 'bot', botId: 'PM' }
    }
    groups.store.put(group)
    const replies = new Map<string, string>()
    const admitted = new Set<string>()
    const sent = Array.from({ length: 5 }, () =>
      Promise.withResolvers<{ sessionId: string; botId: string }>()
    )
    let next = 0
    host.mockResolvedValue({
      deps: {
        store: {
          getConversation: () => ({}),
          requireWritableRecord: () => ({ lease: { runtimeFence: 1 } })
        }
      },
      close: async () => {},
      send: async (
        _caller: unknown,
        input: { envelope: { sessionId: string; clientOperationId: string }; beforeRun: () => void }
      ) => {
        input.beforeRun()
        const { sessionId, clientOperationId } = input.envelope
        admitted.add(sessionId)
        const member = groups.store.memberOf(sessionId)!.member
        sent[next++].resolve({ sessionId, botId: member.botId })
        return { ok: true, value: { clientMessageId: clientOperationId } }
      },
      journalReads: (sessionId: string) => ({
        operationSent: () => admitted.has(sessionId),
        operationWindow: () => ({
          snapshot: {
            items: [
              {
                itemId: 'turn',
                revision: 1,
                sequence: 1,
                observedAt: 1,
                body: {
                  kind: 'turn',
                  turnId: 'turn',
                  state: 'completed',
                  userItemId: 'prompt',
                  completedAt: 2
                }
              },
              {
                itemId: 'prompt',
                revision: 1,
                sequence: 2,
                observedAt: 1,
                turnScope: { kind: 'turn', turnItemId: 'turn' },
                body: { kind: 'message', role: 'user', blocks: [] }
              },
              {
                itemId: 'reply',
                revision: 1,
                sequence: 3,
                observedAt: 2,
                turnScope: { kind: 'turn', turnItemId: 'turn' },
                body: {
                  kind: 'message',
                  role: 'assistant',
                  blocks: [{ type: 'text', text: replies.get(sessionId) }]
                }
              }
            ],
            submissions: [
              {
                clientMessageId: sessionId.slice('bot-group-member-run-'.length),
                providerItemId: 'prompt',
                dispatchState: 'accepted'
              }
            ]
          }
        })
      })
    })
    await groups.send({
      groupId: 'room',
      revision: 1,
      messageId: '804dfafd-a928-47f0-b110-0cbbb63f350f',
      text: 'Export the orders.'
    })
    const path = [
      ['PM', '@Architect design it'],
      ['Architect', '@Engineer implement it'],
      ['Engineer', 'The code is ready @Architect'],
      ['Architect', 'Design verified'],
      ['PM', 'Delivered. Thanks @Architect']
    ]
    for (const [i, [botId, answer]] of path.entries()) {
      const dispatch = await sent[i].promise
      expect(dispatch.botId).toBe(botId)
      expect(projectTaskHostHasWork(db)).toBe(true)
      replies.set(dispatch.sessionId, answer)
      if (botId === 'Engineer') {
        // The provider journal committed the reply but the old host missed its notification.
        await new Promise<void>((resolve) => setImmediate(resolve))
        db.close()
        db = new OrchestrationDb(dbPath)
        service = newService()
        groups = runtimeBotGroups(service)
        await reconcileProjectTaskRuns(groups, () => true)
      } else {
        await noteBotGroupMemberReply(service, dispatch.sessionId, 'turn')
      }
    }
    expect(projectTaskHostHasWork(db)).toBe(false)
    expect(groups.store.pending()).toEqual([])
    expect(
      groups.store.roomMessages('room', undefined, 10).map((m) => [m.taskId, m.turns[0].reply])
    ).toEqual(path.map(([, answer]) => ['room', answer]))
    expect(new Set(admitted).size).toBe(5)
  } finally {
    db.close()
    rmSync(directory, { recursive: true, force: true })
  }
})
