import { createEphemeralAgentSessionClaimSigner } from '../runtime/agent-session/ownership/agent-session-claim-identity'
import { closeBotsDbStores, handleBotsDbRequest } from './db-worker/bots-db-worker-entry'
import {
  ProjectChatHistoryPageSchema,
  type ProjectChatHistoryQuery
} from '../../shared/bots/project-chat-history'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { makeTestBot } from '../../shared/bots/bot.test-fixture'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { RpcDispatcher } from '../runtime/rpc/dispatcher'
import { BOT_GROUP_METHODS } from '../runtime/rpc/methods/bot-groups'
import { runtimeBotGroups } from './bot-group-runtime'
import { agentSessionRecordFixture } from '../native-chat/testing/agent-session-record-test-fixture'
import { admitsProjectChatHistory } from '../runtime/agent-session/environment/project-chat-history-proof'

it('binds a history grant to the specific session and live lease incarnation', () => {
  const { lease } = agentSessionRecordFixture({ sessionId: 'bot-group-member-run-one' })
  const current = { ...lease, claimStatus: 'reserved' as const, reservedSpawnToken: 'spawn-a' }
  const signer = createEphemeralAgentSessionClaimSigner('host')
  const sign = signer.projectChatHistoryProof.bind(signer)
  const proof = sign(current.sessionId, 'spawn-a')
  const other = createEphemeralAgentSessionClaimSigner('host')
  expect(admitsProjectChatHistory(current, proof, other.projectChatHistoryProof.bind(other))).toBe(
    false
  )
  expect(admitsProjectChatHistory(current, proof, sign)).toBe(true)
  expect(
    admitsProjectChatHistory({ ...current, sessionId: 'bot-group-member-run-two' }, proof, sign)
  ).toBe(false)
  expect(admitsProjectChatHistory({ ...current, reservedSpawnToken: 'spawn-b' }, proof, sign)).toBe(
    false
  )
  expect(admitsProjectChatHistory({ ...current, claimStatus: 'released' }, proof, sign)).toBe(false)
})

it('returns one durable post across desktop and phone retries while refusing agent room selectors', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-project-chat-client-'))
  let runtime: OrcaRuntimeService | undefined
  try {
    testState.dir = directory
    const store = createStore()
    const project = makeRepo({ id: 'repo', kind: 'folder', path: join(directory, 'project') })
    await mkdir(project.path)
    store.addRepo(project)
    const bot = makeTestBot()
    store.saveBot(bot)
    store.updateSettings({ botsEnabled: true })
    class TestRuntime extends OrcaRuntimeService {
      override async readProjectChatHistory(query: ProjectChatHistoryQuery) {
        const result = handleBotsDbRequest({
          id: 1,
          store: 'projectHistory',
          op: 'read',
          path: join(directory, 'rooms.sqlite'),
          args: [query]
        })
        if (!result.ok) {
          throw new Error(result.error)
        }
        return ProjectChatHistoryPageSchema.parse(result.value)
      }
    }
    runtime = new TestRuntime(store)
    runtime.setOrchestrationDb(new OrchestrationDb(join(directory, 'rooms.sqlite')))
    const groups = runtimeBotGroups(runtime)
    groups.store.put({
      id: 'room',
      name: 'One question',
      projectId: 'repo',
      hostId: 'local',
      conversationKind: 'task',
      folder: 'room-home',
      folderWorkspaceId: 'room-home',
      createdAt: 1,
      revision: 1,
      replyMode: { kind: 'mentions' },
      members: [{ botId: bot.id, sessionId: 'bot-group-member-one' }]
    })
    const desktop = new RpcDispatcher({ runtime, methods: BOT_GROUP_METHODS })
    const phone = new RpcDispatcher({
      runtime,
      methods: BOT_GROUP_METHODS,
      callerScope: { kind: 'mobile' }
    })
    const paired = {
      pairedDeviceId: 'phone',
      caller: { kind: 'paired-device' as const, deviceId: 'phone' }
    }
    const request = {
      id: 'first',
      authToken: 'test',
      method: 'bots.groups.send',
      params: {
        groupId: 'room',
        revision: 1,
        messageId: '211ab398-4fac-4288-869b-b39dd8ae3301',
        text: '财务格式 CSV'
      }
    }
    const first = await desktop.dispatch(request, { caller: { kind: 'desktop' } })
    const retry = await phone.dispatch({ ...request, id: 'second' }, paired)
    expect(first).toMatchObject({
      ok: true,
      result: { message: { taskId: 'room', text: '财务格式 CSV', turns: [] } }
    })
    expect(retry).toMatchObject({
      ok: true,
      result: { message: { id: request.params.messageId, sequence: 1 } }
    })
    const history = {
      ...request,
      method: 'bots.groups.history',
      params: { groupId: 'room', query: '财务格式' }
    }
    expect(await phone.dispatch(history, paired)).toMatchObject({
      ok: true,
      result: { entries: [{ id: request.params.messageId, authorId: 'owner' }] }
    })
    expect(await desktop.dispatch(history, { caller: { kind: 'local-cli' } })).toMatchObject({
      ok: false
    })
    expect(
      await phone.dispatch(history, { ...paired, caller: { ...paired.caller, agent: true } })
    ).toMatchObject({ ok: false })
  } finally {
    closeBotsDbStores()
    runtime?.getExistingOrchestrationDb()?.close()
    await closeTestStores()
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
})
