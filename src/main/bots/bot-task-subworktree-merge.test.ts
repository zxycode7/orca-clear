import { randomUUID } from 'node:crypto'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import SyncDatabase from '../sqlite/sync-database'
import { BotGroupRuntime } from './bot-group-runtime'
import { BotGroupStore } from './bot-group-store'
import {
  allocateSubWorktree,
  drainSubWorktreeMergeQueue,
  enqueueSubWorktreeMerge,
  recoverPendingSubWorktreeMerges
} from './bot-task-subworktree-merge'
import { ensureParallelItemWorkspace } from './bot-task-workspace'

const tempRoots: string[] = []
const openDatabases: SyncDatabase[] = []

afterEach(async () => {
  await closeTestStores()
  for (const db of openDatabases.splice(0)) {
    db.close()
  }
  for (const root of tempRoots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await gitExecFileAsync(args, { cwd })
  return stdout.trim()
}

async function commitFile(
  worktreePath: string,
  relativePath: string,
  content: string,
  message: string
): Promise<string> {
  await writeFile(join(worktreePath, relativePath), content, 'utf8')
  await git(worktreePath, ['add', relativePath])
  await git(worktreePath, [
    '-c',
    'user.name=Test Author',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--quiet',
    '-m',
    message
  ])
  return git(worktreePath, ['rev-parse', 'HEAD'])
}

async function exists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

async function createGitGroupFixture(groupId: string, initialFiles?: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'orca-subwt-'))
  tempRoots.push(root)
  const repoPath = join(root, 'repo')
  const groupWorktreePath = join(root, 'group-worktree')
  const subWorktreeRootDir = join(root, 'sub-worktrees')
  await mkdir(repoPath, { recursive: true })

  await git(repoPath, ['init', '--quiet'])
  await git(repoPath, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
  await git(repoPath, ['config', 'core.hooksPath', join(root, 'no-hooks')])
  await writeFile(join(repoPath, 'README.md'), 'root\n', 'utf8')
  for (const [file, content] of Object.entries(initialFiles ?? {})) {
    await writeFile(join(repoPath, file), content, 'utf8')
  }
  await git(repoPath, ['add', '.'])
  await git(repoPath, [
    '-c',
    'user.name=Test Author',
    '-c',
    'user.email=test@example.com',
    'commit',
    '--quiet',
    '-m',
    'initial'
  ])
  const baseCommit = await git(repoPath, ['rev-parse', 'HEAD'])
  const groupBranch = `task-${groupId}`
  await git(repoPath, ['worktree', 'add', '-b', groupBranch, groupWorktreePath, baseCommit])

  const dbPath = join(root, 'bot-groups.sqlite')
  const db = new SyncDatabase(dbPath)
  openDatabases.push(db)
  const store = new BotGroupStore(db)
  return {
    root,
    repoPath,
    groupWorktreePath,
    subWorktreeRootDir,
    groupBranch,
    baseCommit,
    dbPath,
    db,
    store
  }
}

describe('parallel Git sub-worktrees and deterministic merge queue', () => {
  it('merges 3 parallel sub-worktrees deterministically by topology order and prunes them', async () => {
    const groupId = 'grp-parallel'
    const fixture = await createGitGroupFixture(groupId)
    const { repoPath, groupWorktreePath, subWorktreeRootDir, groupBranch, baseCommit, store } =
      fixture

    // Allocate 3 sub-worktrees concurrently with out-of-order topologyOrder values.
    const [entry3, entry1, entry2] = await Promise.all([
      allocateSubWorktree({
        store,
        groupId,
        planId: 'plan-1',
        itemId: 'item-3',
        operationId: 'op-3',
        topologyOrder: 2,
        maxConcurrentSubWorktrees: 3,
        groupBranch,
        groupWorktreePath,
        repoPath,
        subWorktreeRootDir
      }),
      allocateSubWorktree({
        store,
        groupId,
        planId: 'plan-1',
        itemId: 'item-1',
        operationId: 'op-1',
        topologyOrder: 0,
        maxConcurrentSubWorktrees: 3,
        groupBranch,
        groupWorktreePath,
        repoPath,
        subWorktreeRootDir
      }),
      allocateSubWorktree({
        store,
        groupId,
        planId: 'plan-1',
        itemId: 'item-2',
        operationId: 'op-2',
        topologyOrder: 1,
        maxConcurrentSubWorktrees: 3,
        groupBranch,
        groupWorktreePath,
        repoPath,
        subWorktreeRootDir
      })
    ])

    expect(entry1.branch).toBe('task-grp-parallel-item-1-r1')
    expect(entry2.branch).toBe('task-grp-parallel-item-2-r1')
    expect(entry3.branch).toBe('task-grp-parallel-item-3-r1')
    expect(new Set([entry1.worktreePath, entry2.worktreePath, entry3.worktreePath]).size).toBe(3)

    // Concurrency limit of 3 blocks a 4th active allocation.
    await expect(
      allocateSubWorktree({
        store,
        groupId,
        planId: 'plan-1',
        itemId: 'item-4',
        operationId: 'op-4',
        maxConcurrentSubWorktrees: 3,
        groupBranch,
        groupWorktreePath,
        repoPath,
        subWorktreeRootDir
      })
    ).rejects.toMatchObject({ code: 'E_BUDGET_EXCEEDED' })

    // Each isolated sub-worktree modifies a separate file in parallel.
    await Promise.all([
      commitFile(entry1.worktreePath, 'alpha.ts', 'export const alpha = 1\n', 'feat: item-1'),
      commitFile(entry2.worktreePath, 'beta.ts', 'export const beta = 2\n', 'feat: item-2'),
      commitFile(entry3.worktreePath, 'gamma.ts', 'export const gamma = 3\n', 'feat: item-3')
    ])

    // Enqueue out of topology order to prove deterministic queue ordering.
    await enqueueSubWorktreeMerge({ store, entryId: entry3.id })
    await enqueueSubWorktreeMerge({ store, entryId: entry1.id })
    await enqueueSubWorktreeMerge({ store, entryId: entry2.id })

    const verifiedOrder: string[] = []
    const result = await drainSubWorktreeMergeQueue(groupId, {
      store,
      groupBranch,
      groupWorktreePath,
      repoPath,
      verifyGroupIntegration: async ({ entry, candidateWorktreePath }) => {
        verifiedOrder.push(entry.itemId)
        if (entry.itemId === 'item-3') {
          expect(await readFile(join(candidateWorktreePath, 'alpha.ts'), 'utf8')).toBe(
            'export const alpha = 1\n'
          )
          expect(await readFile(join(candidateWorktreePath, 'beta.ts'), 'utf8')).toBe(
            'export const beta = 2\n'
          )
        }
        return { ok: true }
      }
    })

    expect(result.conflicts).toEqual([])
    expect(result.merged.map((entry) => entry.itemId)).toEqual(['item-1', 'item-2', 'item-3'])
    expect(verifiedOrder).toEqual(['item-1', 'item-2', 'item-3'])

    const commitSubjects = (
      await git(groupWorktreePath, ['log', '--reverse', '--pretty=%s', `${baseCommit}..HEAD`])
    ).split('\n')
    expect(commitSubjects).toEqual(['feat: item-1', 'feat: item-2', 'feat: item-3'])

    expect(await readFile(join(groupWorktreePath, 'alpha.ts'), 'utf8')).toBe(
      'export const alpha = 1\n'
    )
    expect(await readFile(join(groupWorktreePath, 'beta.ts'), 'utf8')).toBe(
      'export const beta = 2\n'
    )
    expect(await readFile(join(groupWorktreePath, 'gamma.ts'), 'utf8')).toBe(
      'export const gamma = 3\n'
    )

    // All temporary sub-worktrees and branches are pruned while immutable mergedCommit SHAs remain stored.
    for (const entry of [entry1, entry2, entry3]) {
      const saved = store.getSubWorktreeMerge(entry.id)
      expect(saved?.status).toBe('merged')
      expect(saved?.mergedCommit).toMatch(/^[0-9a-f]{40}$/)
      expect(await exists(entry.worktreePath)).toBe(false)
      await expect(
        git(repoPath, ['rev-parse', '--verify', `refs/heads/${entry.branch}`])
      ).rejects.toThrow()
    }
    const worktreeList = await git(repoPath, ['worktree', 'list', '--porcelain'])
    expect(worktreeList).not.toContain(entry1.branch)
    expect(worktreeList).not.toContain(entry2.branch)
    expect(worktreeList).not.toContain(entry3.branch)

    // Quota frees up immediately after merge + prune.
    const nextRound = await allocateSubWorktree({
      store,
      groupId,
      planId: 'plan-1',
      itemId: 'item-4',
      operationId: 'op-4',
      round: 2,
      maxConcurrentSubWorktrees: 3,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })
    expect(nextRound.branch).toBe('task-grp-parallel-item-4-r2')
    expect(nextRound.baseCommit).toBe(result.groupHead)
  })

  it('preserves both commits and leaves worktrees clean when 2 sub-worktrees conflict on the same line', async () => {
    const groupId = 'grp-conflict'
    const fixture = await createGitGroupFixture(groupId, {
      'shared.txt': 'line = base\n'
    })
    const { repoPath, groupWorktreePath, subWorktreeRootDir, groupBranch, store } = fixture

    const first = await allocateSubWorktree({
      store,
      groupId,
      planId: 'plan-c',
      itemId: 'item-1',
      operationId: 'op-c1',
      topologyOrder: 0,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })
    const second = await allocateSubWorktree({
      store,
      groupId,
      planId: 'plan-c',
      itemId: 'item-2',
      operationId: 'op-c2',
      topologyOrder: 1,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })

    const sha1 = await commitFile(
      first.worktreePath,
      'shared.txt',
      'line = from-item-1\n',
      'feat: first edit'
    )
    const sha2 = await commitFile(
      second.worktreePath,
      'shared.txt',
      'line = from-item-2\n',
      'feat: second edit'
    )

    await enqueueSubWorktreeMerge({ store, entryId: first.id })
    await enqueueSubWorktreeMerge({ store, entryId: second.id })

    const result = await drainSubWorktreeMergeQueue(groupId, {
      store,
      groupBranch,
      groupWorktreePath,
      repoPath
    })

    expect(result.merged.map((entry) => entry.itemId)).toEqual(['item-1'])
    expect(result.conflicts).toHaveLength(1)
    const [conflict] = result.conflicts
    expect(conflict.error).toBeInstanceOf(OrcaDiagnosticError)
    expect(conflict.error.code).toBe('E_WORKSPACE_CONFLICT')
    expect(conflict.conflictFiles).toEqual(['shared.txt'])
    expect(conflict.groupBranchCommit).toBe(sha1)
    expect(conflict.subWorktreeCommit).toBe(sha2)

    const savedConflict = store.getSubWorktreeMerge(second.id)
    expect(savedConflict).toMatchObject({
      status: 'conflict',
      headCommit: sha2,
      conflictBaseCommit: sha1,
      conflictFiles: ['shared.txt']
    })

    // Neither commit was lost, and both worktrees remain completely clean.
    expect(await git(repoPath, ['cat-file', '-t', sha1])).toBe('commit')
    expect(await git(repoPath, ['cat-file', '-t', sha2])).toBe('commit')
    expect(await git(groupWorktreePath, ['status', '--porcelain'])).toBe('')
    expect(await git(second.worktreePath, ['status', '--porcelain'])).toBe('')
    expect(await readFile(join(groupWorktreePath, 'shared.txt'), 'utf8')).toBe(
      'line = from-item-1\n'
    )
    expect(await readFile(join(second.worktreePath, 'shared.txt'), 'utf8')).toBe(
      'line = from-item-2\n'
    )

    // A bounded conflict-resolution turn can reconcile on top of groupBranch, re-enqueue, and land cleanly.
    await git(second.worktreePath, ['reset', '--hard', sha1])
    await commitFile(
      second.worktreePath,
      'shared.txt',
      'line = from-item-1 + from-item-2\n',
      'fix: resolve shared.txt conflict'
    )
    const requeued = await enqueueSubWorktreeMerge({ store, entryId: second.id })
    expect(requeued.status).toBe('queued-merge')
    expect(requeued.conflictFiles).toBeUndefined()

    const afterResolution = await drainSubWorktreeMergeQueue(groupId, {
      store,
      groupBranch,
      groupWorktreePath,
      repoPath
    })
    expect(afterResolution.conflicts).toEqual([])
    expect(afterResolution.merged.map((entry) => entry.itemId)).toEqual(['item-2'])
    expect(await readFile(join(groupWorktreePath, 'shared.txt'), 'utf8')).toBe(
      'line = from-item-1 + from-item-2\n'
    )
    expect(await exists(second.worktreePath)).toBe(false)
  })

  it('recovers idempotently across simulated mid-merge restarts without duplicating commits', async () => {
    const groupId = 'grp-recovery'
    const fixture = await createGitGroupFixture(groupId)
    const {
      repoPath,
      groupWorktreePath,
      subWorktreeRootDir,
      groupBranch,
      baseCommit,
      dbPath,
      db,
      store
    } = fixture

    const entry1 = await allocateSubWorktree({
      store,
      groupId,
      planId: 'plan-r',
      itemId: 'item-1',
      operationId: 'op-r1',
      topologyOrder: 0,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })
    const entry2 = await allocateSubWorktree({
      store,
      groupId,
      planId: 'plan-r',
      itemId: 'item-2',
      operationId: 'op-r2',
      topologyOrder: 1,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })

    await commitFile(entry1.worktreePath, 'one.txt', 'one\n', 'feat: one')
    await commitFile(entry2.worktreePath, 'two.txt', 'two\n', 'feat: two')
    await enqueueSubWorktreeMerge({ store, entryId: entry1.id })
    await enqueueSubWorktreeMerge({ store, entryId: entry2.id })

    // Simulate process crash right after groupBranch advances for item-2, before SQLite persists 'merged'.
    await expect(
      drainSubWorktreeMergeQueue(groupId, {
        store,
        groupBranch,
        groupWorktreePath,
        repoPath,
        onStageTransition: (stage, entry) => {
          if (stage === 'after-group-ref-advance' && entry.itemId === 'item-2') {
            throw new Error('simulated crash after ref advance')
          }
        }
      })
    ).rejects.toThrow('simulated crash after ref advance')

    // Simulate host restart by reopening SQLite on a fresh BotGroupStore instance.
    db.close()
    openDatabases.splice(openDatabases.indexOf(db), 1)
    const reopenedDb = new SyncDatabase(dbPath)
    openDatabases.push(reopenedDb)
    const reopenedStore = new BotGroupStore(reopenedDb)

    expect(reopenedStore.getSubWorktreeMerge(entry2.id)?.status).toBe('merging')
    expect(await readFile(join(groupWorktreePath, 'two.txt'), 'utf8')).toBe('two\n')

    const firstRecovery = await recoverPendingSubWorktreeMerges({
      store: reopenedStore,
      groupId,
      groupBranch,
      groupWorktreePath,
      repoPath
    })
    expect(firstRecovery.alreadyMerged.map((entry) => entry.itemId)).toEqual(['item-2'])
    expect(firstRecovery.resumed.merged).toEqual([])
    expect(reopenedStore.getSubWorktreeMerge(entry2.id)?.status).toBe('merged')
    expect(await exists(entry2.worktreePath)).toBe(false)
    expect(await git(groupWorktreePath, ['rev-list', '--count', `${baseCommit}..HEAD`])).toBe('2')

    // Running recovery again is completely idempotent.
    const secondRecovery = await recoverPendingSubWorktreeMerges({
      store: reopenedStore,
      groupId,
      groupBranch,
      groupWorktreePath,
      repoPath
    })
    expect(secondRecovery.alreadyMerged).toEqual([])
    expect(secondRecovery.resumed.merged).toEqual([])
    expect(await git(groupWorktreePath, ['rev-list', '--count', `${baseCommit}..HEAD`])).toBe('2')

    // Also simulate a crash BEFORE git merge starts while status is 'merging'.
    const entry3 = await allocateSubWorktree({
      store: reopenedStore,
      groupId,
      planId: 'plan-r',
      itemId: 'item-3',
      operationId: 'op-r3',
      topologyOrder: 2,
      groupBranch,
      groupWorktreePath,
      repoPath,
      subWorktreeRootDir
    })
    await commitFile(entry3.worktreePath, 'three.txt', 'three\n', 'feat: three')
    await enqueueSubWorktreeMerge({ store: reopenedStore, entryId: entry3.id })

    await expect(
      drainSubWorktreeMergeQueue(groupId, {
        store: reopenedStore,
        groupBranch,
        groupWorktreePath,
        repoPath,
        onStageTransition: (stage, entry) => {
          if (stage === 'before-git-merge' && entry.itemId === 'item-3') {
            throw new Error('simulated crash before git merge')
          }
        }
      })
    ).rejects.toThrow('simulated crash before git merge')

    expect(reopenedStore.getSubWorktreeMerge(entry3.id)?.status).toBe('merging')
    expect(await git(groupWorktreePath, ['rev-list', '--count', `${baseCommit}..HEAD`])).toBe('2')

    const thirdRecovery = await recoverPendingSubWorktreeMerges({
      store: reopenedStore,
      groupId,
      groupBranch,
      groupWorktreePath,
      repoPath
    })
    expect(thirdRecovery.resumed.merged.map((entry) => entry.itemId)).toEqual(['item-3'])
    expect(await readFile(join(groupWorktreePath, 'three.txt'), 'utf8')).toBe('three\n')
    expect(await git(groupWorktreePath, ['rev-list', '--count', `${baseCommit}..HEAD`])).toBe('3')
    expect(await exists(entry3.worktreePath)).toBe(false)
  })

  it('reuses primary group workspace for single-writer runs and allocates managed sub-worktrees when concurrentWritableCount >= 2', async () => {
    const root = await mkdtemp(join(tmpdir(), 'orca-parallel-ws-'))
    tempRoots.push(root)
    testState.dir = join(root, 'profile')
    await mkdir(testState.dir, { recursive: true })
    const repoPath = join(root, 'repo')
    await mkdir(repoPath, { recursive: true })

    await git(repoPath, ['init', '--quiet'])
    await git(repoPath, ['symbolic-ref', 'HEAD', 'refs/heads/main'])
    await git(repoPath, ['config', 'core.hooksPath', join(root, 'no-hooks')])
    await commitFile(repoPath, 'index.txt', 'base\n', 'base')

    const runtimeStore = createStore()
    runtimeStore.updateSettings({ workspaceDir: join(root, 'groups') })
    const repo = makeRepo({
      path: repoPath,
      worktreeBaseRef: 'main',
      worktreeBasePath: join(root, 'groups')
    })
    runtimeStore.addRepo(repo)
    const runtime = new OrcaRuntimeService(runtimeStore)
    const groups = new BotGroupRuntime(runtime)

    const groupId = `group-${randomUUID().slice(0, 8)}`
    const group: BotGroup = {
      id: groupId,
      name: 'Parallel Squad',
      hostId: 'local',
      revision: 1,
      folder: 'group-parallel-squad',
      folderWorkspaceId: 'home-parallel-squad',
      projectId: repo.id,
      projectHostId: 'local',
      createdAt: Date.now(),
      members: [],
      replyMode: { kind: 'mentions' }
    }
    groups.store.put(group)

    const single = await ensureParallelItemWorkspace({
      groups,
      groupId,
      planId: 'plan-ws',
      itemId: 'solo',
      operationId: 'op-solo',
      readOnly: false,
      concurrentWritableCount: 1
    })
    expect(single.kind).toBe('primary')
    expect(groups.store.listSubWorktreeMerges(groupId)).toEqual([])

    const readOnly = await ensureParallelItemWorkspace({
      groups,
      groupId,
      planId: 'plan-ws',
      itemId: 'reviewer',
      operationId: 'op-ro',
      readOnly: true,
      concurrentWritableCount: 3
    })
    expect(readOnly.kind).toBe('primary')
    expect(groups.store.listSubWorktreeMerges(groupId)).toEqual([])

    const [first, second] = await Promise.all([
      ensureParallelItemWorkspace({
        groups,
        groupId,
        planId: 'plan-ws',
        itemId: 'frontend',
        operationId: 'op-fe',
        readOnly: false,
        concurrentWritableCount: 2,
        topologyOrder: 0
      }),
      ensureParallelItemWorkspace({
        groups,
        groupId,
        planId: 'plan-ws',
        itemId: 'backend',
        operationId: 'op-be',
        readOnly: false,
        concurrentWritableCount: 2,
        topologyOrder: 1
      })
    ])

    expect(first.kind).toBe('sub-worktree')
    expect(second.kind).toBe('sub-worktree')
    if (first.kind === 'sub-worktree' && second.kind === 'sub-worktree') {
      expect(first.workspace.path).not.toBe(single.workspace.path)
      expect(second.workspace.path).not.toBe(single.workspace.path)
      expect(first.workspace.path).not.toBe(second.workspace.path)
      expect(first.entry.branch).toBe(`task-${groupId}-frontend-r1`)
      expect(second.entry.branch).toBe(`task-${groupId}-backend-r1`)
      expect(groups.store.listSubWorktreeMerges(groupId)).toHaveLength(2)
    }
  })
})
