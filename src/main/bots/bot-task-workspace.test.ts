import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import {
  closeTestStores,
  createStore,
  makeRepo,
  testState
} from '../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { provisionProjectTaskWorkspace, taskWorkspaceStatus } from './bot-task-workspace'

it('allocates separate managed branches at the baseline without copying dirty project files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'orca-task-git-'))
  try {
    testState.dir = join(root, 'profile')
    await mkdir(testState.dir)
    const repoPath = join(root, 'repo')
    await mkdir(repoPath)
    const git = (args: string[]) => gitExecFileAsync(args, { cwd: repoPath })
    await git(['init', '--quiet'])
    await git(['symbolic-ref', 'HEAD', 'refs/heads/main'])
    await git(['config', 'core.hooksPath', join(root, 'no-hooks')])
    await writeFile(join(repoPath, 'index.txt'), 'base')
    await git(['add', 'index.txt'])
    await git([
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--quiet',
      '-m',
      'base'
    ])
    const tip = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    await writeFile(join(repoPath, 'index.txt'), 'original edits')
    const store = createStore()
    store.updateSettings({ workspaceDir: join(root, 'groups') })
    const repo = makeRepo({
      path: repoPath,
      worktreeBaseRef: 'main',
      worktreeBasePath: join(root, 'groups')
    })
    store.addRepo(repo)
    const host = new OrcaRuntimeService(store)
    const create = () =>
      provisionProjectTaskWorkspace(host, repo.id, randomUUID(), 'Independent task', 'local')
    const [a, b] = await Promise.all([create(), create()])
    expect(a).toMatchObject({ kind: 'git', baseCommit: tip })
    expect(b).toMatchObject({ kind: 'git', baseCommit: tip })
    expect(a.workspaceId).not.toBe(b.workspaceId)
    await writeFile(join(a.path, 'index.txt'), 'group edit')
    expect(await readFile(join(b.path, 'index.txt'), 'utf8')).toBe('base')
    expect(await readFile(join(repoPath, 'index.txt'), 'utf8')).toBe('original edits')
    expect(await taskWorkspaceStatus(host, 'unused', a)).toMatchObject({
      workingChanges: 1,
      unmergedCommits: 0
    })
    await gitExecFileAsync(
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '-qam',
        'group change'
      ],
      { cwd: a.path }
    )
    expect(await taskWorkspaceStatus(host, 'unused', a)).toMatchObject({
      workingChanges: 0,
      unmergedCommits: 1
    })
  } finally {
    await closeTestStores()
    await rm(root, { recursive: true, force: true })
  }
})
