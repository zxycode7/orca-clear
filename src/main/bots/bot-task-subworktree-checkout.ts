import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { RuntimeRepoSelector } from '../runtime/workspaces/catalog/runtime-repo-selector'
import { removeTree } from '../../shared/file-write/windows-transient-lock-removal'
import {
  isCommitAncestor,
  pathExists,
  runSubWorktreeGit,
  tryRevParseCommit,
  type SubWorktreeGitOptions
} from './bot-task-subworktree-git'

export type CreatedSubWorktreeCheckout = {
  branch: string
  worktreePath: string
  workspaceId?: string
}

export function buildSubWorktreeBranchName(groupId: string, itemId: string, round: number): string {
  const sanitize = (segment: string) =>
    segment
      .trim()
      .replace(/[^A-Za-z0-9._-]+/g, '-')
      .replace(/\.{2,}/g, '.')
      .replace(/^[.-]+|[.-]+$/g, '')
      .replace(/\.lock$/i, '') || 'task'
  return `task-${sanitize(groupId)}-${sanitize(itemId)}-r${round}`
}

export async function createSubWorktreeCheckout(args: {
  groupId: string
  itemId: string
  branch: string
  baseCommit: string
  groupBranch: string
  groupWorktreePath: string
  repoPath?: string
  subWorktreeRootDir?: string
  displayName?: string
  runtime?: OrcaRuntimeService
  repoSelector?: RuntimeRepoSelector
  gitOptions?: SubWorktreeGitOptions
}): Promise<CreatedSubWorktreeCheckout> {
  if (args.runtime && args.repoSelector) {
    const { worktree } = await args.runtime.createManagedWorktree({
      repoSelector: args.repoSelector,
      name: args.branch,
      branchNameOverride: args.branch,
      baseBranch: args.groupBranch,
      allowLocalBaseFallback: true,
      branchIntent: 'create-exact',
      displayName: args.displayName ?? `Sub-task ${args.itemId}`,
      displayNameKind: 'user',
      setupDecision: 'skip',
      promisedAgentChat: true,
      activate: false,
      runHooks: false
    })
    return {
      branch: worktree.branch.replace(/^refs\/heads\//, ''),
      worktreePath: worktree.path,
      workspaceId: worktree.id
    }
  }
  const parentDir =
    args.subWorktreeRootDir ??
    join(
      dirname(args.groupWorktreePath),
      '.orca-subworktrees',
      createHash('sha256').update(args.groupId).digest('hex').slice(0, 12)
    )
  const worktreePath = join(parentDir, args.branch)
  await mkdir(dirname(worktreePath), { recursive: true })
  await runSubWorktreeGit(
    args.repoPath ?? args.groupWorktreePath,
    ['worktree', 'add', '-b', args.branch, worktreePath, args.baseCommit],
    args.gitOptions
  )
  return { branch: args.branch, worktreePath }
}

export async function pruneSubWorktreeCheckout(args: {
  repoCwd: string
  worktreePath: string
  branch: string
  groupBranch: string
  mergedCommit?: string
  allowUnmergedDelete?: boolean
  runtime?: OrcaRuntimeService
  workspaceId?: string
  hostId?: string
  gitOptions?: SubWorktreeGitOptions
}): Promise<boolean> {
  if (args.branch === args.groupBranch) {
    return false
  }
  if (!args.allowUnmergedDelete) {
    if (!args.mergedCommit) {
      return false
    }
    const mergedIntoGroup = await isCommitAncestor(
      args.repoCwd,
      args.mergedCommit,
      `refs/heads/${args.groupBranch}`,
      args.gitOptions
    )
    if (!mergedIntoGroup) {
      return false
    }
  }
  if (args.runtime && args.workspaceId) {
    await args.runtime
      .removeManagedWorktree(args.workspaceId, {
        force: true,
        runHooks: false,
        allowUnverifiedPtyStop: true,
        waitForBackgroundRemoval: true,
        ...(args.hostId ? { hostId: args.hostId } : {})
      })
      .catch(() => undefined)
  }
  try {
    await runSubWorktreeGit(
      args.repoCwd,
      ['worktree', 'remove', '--force', args.worktreePath],
      args.gitOptions
    )
  } catch {
    if (await pathExists(args.worktreePath)) {
      await removeTree(args.worktreePath)
    }
  }
  await runSubWorktreeGit(args.repoCwd, ['worktree', 'prune'], args.gitOptions).catch(
    () => undefined
  )
  const branchRef = `refs/heads/${args.branch}`
  if (await tryRevParseCommit(args.repoCwd, branchRef, args.gitOptions)) {
    // Ancestry into groupBranch was already verified above; `-d` compares against repoCwd's HEAD (e.g. main).
    await runSubWorktreeGit(args.repoCwd, ['branch', '-D', args.branch], args.gitOptions)
  }
  return !(await pathExists(args.worktreePath))
}
