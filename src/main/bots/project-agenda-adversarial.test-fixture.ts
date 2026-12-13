import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotGroupRuntime } from './bot-group-runtime'
import {
  approveAgenda,
  finishAgendaTurn,
  submitStructuredAgendaProposal
} from './project-agenda-runtime'

export function createAdversarialAgendaFixture() {
  const dir = mkdtempSync(join(tmpdir(), 'orca-adv-agenda-'))
  const workspace = mkdtempSync(join(tmpdir(), 'orca-adv-ws-'))
  const artifacts = mkdtempSync(join(tmpdir(), 'orca-adv-art-'))
  const dbPath = join(dir, 'room.db')
  let db = new OrchestrationDb(dbPath)
  const bots = [
    makeTestBot({ id: 'lead', name: 'Lead', agent: 'claude' }),
    makeTestBot({ id: 'dev', name: 'Dev', agent: 'codex' }),
    makeTestBot({ id: 'arch', name: 'ArchReviewer', agent: 'claude' }),
    makeTestBot({ id: 'sec', name: 'SecReviewer', agent: 'antigravity' })
  ]
  const room: BotGroup = {
    id: 'room-adv',
    name: 'Cross-Model Delivery',
    hostId: 'local',
    projectId: 'project',
    conversationKind: 'task',
    revision: 1,
    folder: 'home',
    folderWorkspaceId: 'home',
    createdAt: 0,
    replyMode: { kind: 'bot', botId: 'lead' },
    members: [
      {
        botId: 'lead',
        sessionId: 's-lead',
        profile: { agent: 'claude', soul: 'Lead', version: 1 }
      },
      { botId: 'dev', sessionId: 's-dev', profile: { agent: 'codex', soul: 'Dev', version: 1 } },
      {
        botId: 'arch',
        sessionId: 's-arch',
        profile: { agent: 'claude', soul: 'Architecture reviewer', version: 1, readOnly: false }
      },
      {
        botId: 'sec',
        sessionId: 's-sec',
        profile: { agent: 'antigravity', soul: 'Security reviewer', version: 1, readOnly: true }
      }
    ]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: agenda persistence uses only the real OrchestrationDb.
  const open = () => new BotGroupRuntime({ getOrchestrationDb: () => db } as OrcaRuntimeService)
  const groups = open()
  groups.store.put(room)
  const source = groups.store.append({
    id: 'plan-adv',
    groupId: room.id,
    taskId: room.id,
    text: 'Implement safe file export',
    author: { kind: 'owner' },
    createdAt: 1,
    turns: [
      {
        operationId: 'op-propose',
        botId: 'lead',
        botName: 'Lead',
        agent: 'claude',
        avatar: null,
        memberSessionId: 's-lead',
        sessionId: 'bot-group-member-run-op-propose'
      }
    ]
  })
  const gateOpts = { workspacePath: workspace, artifactBaseDir: artifacts }
  return {
    bots,
    room,
    source,
    groups,
    workspace,
    gateOpts,
    async approvePlan(): Promise<BotGroupMessage> {
      writeFileSync(join(workspace, 'ready.ok'), 'ok\n', 'utf8')
      submitStructuredAgendaProposal(groups, room, bots, source, source.turns[0], {
        title: 'Safe file export',
        budget: { maxAutoRepairRounds: 2, maxItemGateRetries: 1 },
        items: [
          {
            owner: 'Dev',
            task: 'Implement export endpoint',
            accept: 'Endpoint validates workspace boundary and writes ready.ok',
            gates: [
              {
                id: 'gate-ready',
                kind: 'file-exists',
                label: 'ready.ok exists',
                targetPath: 'ready.ok',
                timeoutMs: 5_000,
                required: true
              }
            ]
          }
        ]
      })
      await finishAgendaTurn(groups, room, source, source.turns[0], 'Drafted.', bots, gateOpts)
      const { posted } = await approveAgenda(
        groups,
        room,
        bots,
        undefined,
        source.id,
        { ...source, id: 'confirm-adv', turns: [] },
        {
          adversarial: {
            enabled: true,
            reviewers: [
              { reviewerId: 'arch-rev', member: 'ArchReviewer', lens: 'architecture-correctness' },
              { reviewerId: 'sec-rev', member: 'SecReviewer', lens: 'security-reliability' }
            ]
          }
        }
      )
      return posted[0]
    },
    restart() {
      db.close()
      db = new OrchestrationDb(dbPath)
      return open()
    },
    dispose() {
      db.close()
      rmSync(dir, { recursive: true, force: true })
      rmSync(workspace, { recursive: true, force: true })
      rmSync(artifacts, { recursive: true, force: true })
    }
  }
}
