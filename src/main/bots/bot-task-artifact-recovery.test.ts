import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  claimProjectTaskRun,
  openProjectTaskRuns
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { BotGroupRuntime } from './bot-group-runtime'
import { provisionProjectTaskWorkspace } from './bot-task-workspace'
import { reconcileProjectTaskRuns } from './bot-task-run-recovery'

vi.mock('./bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHostUnlessShuttingDown: () => ({
    journalReads: () => ({ operationWindow: () => ({ snapshot: { items: [], submissions: [] } }) }),
    sendAnswer: (sessionId: string) => ({
      kind: sessionId.endsWith('-unknown') ? 'unknown' : 'absent'
    }),
    agentRunning: () => false
  })
}))

it('recovers a marked Git delivery once after losing the provider receipt and holds its writer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-commit-recovery-'))
  try {
    testState.dir = join(root, 'profile')
    await mkdir(testState.dir)
    const source = join(root, 'source')
    await mkdir(source)
    const git = (cwd: string, ...args: string[]) => gitExecFileAsync(args, { cwd })
    await git(source, 'init', '-q')
    await git(source, 'symbolic-ref', 'HEAD', 'refs/heads/main')
    await git(source, 'config', 'user.name', 'Delivery fixture')
    await git(source, 'config', 'user.email', 'delivery@example.com')
    await git(source, 'config', 'commit.gpgSign', 'false')
    await git(source, 'config', 'core.hooksPath', join(root, 'no-hooks'))
    await git(source, 'commit', '--allow-empty', '-qm', 'Base')
    const store = createStore()
    store.updateSettings({ workspaceDir: join(root, 'tasks') })
    const repo = makeRepo({
      path: source,
      worktreeBaseRef: 'main',
      worktreeBasePath: join(root, 'tasks')
    })
    store.addRepo(repo)
    const runtime = new OrcaRuntimeService(store)
    const groups = new BotGroupRuntime(runtime)
    const db = runtime.getOrchestrationDb()
    const member = { botId: 'writer', sessionId: 'bot-group-member-writer' }
    for (const id of ['delivered', 'reserved', 'unknown']) {
      const workspace = await provisionProjectTaskWorkspace(runtime, repo.id, id, id, 'local')
      groups.store.put({
        id,
        name: id,
        hostId: 'local',
        revision: 1,
        createdAt: 1,
        projectId: repo.id,
        folder: root,
        folderWorkspaceId: 'room-home',
        members: [member],
        replyMode: { kind: 'all' },
        taskWorkspace: workspace
      })
      groups.store.append(
        {
          id: `post-${id}`,
          groupId: id,
          taskId: id,
          author: { kind: 'owner' },
          text: 'Deliver the file.',
          createdAt: 1,
          turns: [
            {
              agent: 'codex',
              operationId: id,
              sessionId: `bot-group-member-run-${id}`,
              memberSessionId: member.sessionId,
              botId: member.botId,
              botName: 'Writer',
              avatar: null,
              workspace: { workspaceId: workspace.workspaceId, path: workspace.path }
            }
          ]
        },
        new Map([[id, 'reserved input']])
      )
      expect(claimProjectTaskRun(db, id)).toBe('claimed')
      if (id === 'delivered') {
        await writeFile(join(workspace.path, 'result.txt'), 'delivered')
        await git(workspace.path, 'add', 'result.txt')
        await git(workspace.path, 'commit', '-qm', 'Done', '-m', 'Orca-Task-Delivery: delivered')
      }
    }
    const work = groups.store.get('delivered').taskWorkspace!
    const head = (await git(work.path, 'rev-parse', 'HEAD')).stdout.trim()
    // This trailer belongs to another branch and cannot settle the reserved assignment.
    await git(
      source,
      'commit',
      '--allow-empty',
      '-qm',
      'Other task',
      '-m',
      'Orca-Task-Delivery: reserved'
    )
    for (let run = 0; run < 2; run++) {
      await reconcileProjectTaskRuns(new BotGroupRuntime(runtime), () => true)
    }
    expect(groups.store.roomMessages('delivered', undefined, 20).map((row) => row.id)).toEqual([
      'post-delivered',
      'git-delivery:delivered'
    ])
    expect(groups.store.message('git-delivery:delivered')).toMatchObject({
      deliveryCommit: head,
      parentOperationId: 'delivered',
      text: `Git commit ${head}`
    })
    expect(groups.store.message('post-delivered')?.turns[0].failure?.code).toBe(
      'groupRunUnverified'
    )
    expect(openProjectTaskRuns(db, 'delivered')[0].state).toBe('unverified')
    expect(groups.store.message('git-delivery:reserved')).toBeNull()
    expect(openProjectTaskRuns(db, 'reserved')[0].state).toBe('running')
    expect(groups.store.pendingContext('reserved')).toBe('reserved input')
    expect(groups.store.message('post-unknown')?.turns[0].failure?.code).toBe('groupRunUnverified')
    expect(groups.store.message('git-delivery:unknown')).toBeNull()
    expect(claimProjectTaskRun(db, 'unknown')).toBe('blocked')
    expect((await git(work.path, 'rev-parse', 'HEAD')).stdout.trim()).toBe(head)
  } finally {
    await closeTestStores()
    await rm(root, { recursive: true, force: true })
  }
})
