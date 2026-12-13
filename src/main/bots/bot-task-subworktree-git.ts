import { access } from 'node:fs/promises'
import { resolve } from 'node:path'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { GitExecOptions } from '../git/command-runner/git-exec-options'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'

const UNMERGED_CODES = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])
const FALLBACK_USER_NAME = 'Orca Merge Queue'
const FALLBACK_USER_EMAIL = 'orca-merge@local'

export type SubWorktreeGitOptions = Omit<GitExecOptions, 'cwd'>

export type SubWorktreeIntegrateOutcome =
  | { kind: 'integrated'; candidateCommit: string }
  | { kind: 'conflict'; conflictFiles: string[]; reason: string }

function readGitErrorDetail(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr.trim() : ''
    const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout.trim() : ''
    if (stderr || stdout) {
      return stderr || stdout
    }
  }
  return error instanceof Error ? error.message : 'Git merge operation failed.'
}

export function runSubWorktreeGit(cwd: string, args: string[], gitOptions?: SubWorktreeGitOptions) {
  return gitExecFileAsync(args, { ...gitOptions, cwd })
}

export async function pathExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath)
    return true
  } catch {
    return false
  }
}

export async function revParseCommit(
  cwd: string,
  ref: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<string> {
  const { stdout } = await runSubWorktreeGit(
    cwd,
    ['rev-parse', '--verify', `${ref}^{commit}`],
    gitOptions
  )
  return stdout.trim()
}

export async function tryRevParseCommit(
  cwd: string,
  ref: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<string | null> {
  try {
    return await revParseCommit(cwd, ref, gitOptions)
  } catch {
    return null
  }
}

export async function isCommitAncestor(
  cwd: string,
  ancestorRef: string,
  descendantRef: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<boolean> {
  try {
    await runSubWorktreeGit(
      cwd,
      ['merge-base', '--is-ancestor', ancestorRef, descendantRef],
      gitOptions
    )
    return true
  } catch {
    return false
  }
}

export async function isWorktreeClean(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<boolean> {
  const { stdout } = await runSubWorktreeGit(
    worktreePath,
    ['status', '--porcelain=v1', '-z'],
    gitOptions
  )
  return stdout.length === 0
}

async function resolveCheckedOutBranch(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<string | null> {
  try {
    const { stdout } = await runSubWorktreeGit(
      worktreePath,
      ['symbolic-ref', '--short', 'HEAD'],
      gitOptions
    )
    return stdout.trim() || null
  } catch {
    return null
  }
}

async function detectInProgressGitOperation(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<'rebase' | 'merge' | 'cherry-pick' | null> {
  const gitPath = async (name: string) => {
    const { stdout } = await runSubWorktreeGit(
      worktreePath,
      ['rev-parse', '--git-path', name],
      gitOptions
    )
    return resolve(worktreePath, stdout.trim())
  }
  const [rebaseMerge, rebaseApply, mergeHead, cherryPickHead] = await Promise.all([
    gitPath('rebase-merge'),
    gitPath('rebase-apply'),
    gitPath('MERGE_HEAD'),
    gitPath('CHERRY_PICK_HEAD')
  ])
  if ((await pathExists(rebaseMerge)) || (await pathExists(rebaseApply))) {
    return 'rebase'
  }
  if (await pathExists(mergeHead)) {
    return 'merge'
  }
  return (await pathExists(cherryPickHead)) ? 'cherry-pick' : null
}

export async function abortInProgressGitOperation(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<boolean> {
  const active = await detectInProgressGitOperation(worktreePath, gitOptions)
  if (!active) {
    return false
  }
  await runSubWorktreeGit(worktreePath, [active, '--abort'], gitOptions)
  return true
}

export async function listUnmergedConflictFiles(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<string[]> {
  const files = new Set<string>()
  const diffOut = await runSubWorktreeGit(
    worktreePath,
    ['diff', '--name-only', '--diff-filter=U', '-z'],
    gitOptions
  )
    .then((result) => result.stdout)
    .catch(() => '')
  for (const item of diffOut.split('\0')) {
    if (item) {
      files.add(item)
    }
  }
  const statusOut = await runSubWorktreeGit(
    worktreePath,
    ['status', '--porcelain=v1', '-z'],
    gitOptions
  )
    .then((result) => result.stdout)
    .catch(() => '')
  const tokens = statusOut.split('\0')
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token || token.length < 4) {
      continue
    }
    const code = token.slice(0, 2)
    const filePath = token.slice(3)
    if (UNMERGED_CODES.has(code) && filePath) {
      files.add(filePath)
    }
    if (code[0] === 'R' || code[0] === 'C' || code[1] === 'R' || code[1] === 'C') {
      index += 1
    }
  }
  return [...files].sort((a, b) => a.localeCompare(b))
}

async function resolveGitIdentityFallbackArgs(
  worktreePath: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<string[]> {
  const readConfig = (key: string) =>
    runSubWorktreeGit(worktreePath, ['config', '--get', key], gitOptions)
      .then((result) => result.stdout.trim())
      .catch(() => '')
  const [name, email] = await Promise.all([readConfig('user.name'), readConfig('user.email')])
  return [
    ...(name ? [] : ['-c', `user.name=${FALLBACK_USER_NAME}`]),
    ...(email ? [] : ['-c', `user.email=${FALLBACK_USER_EMAIL}`])
  ]
}

export async function integrateSubWorktreeOntoTarget(args: {
  worktreePath: string
  targetCommit: string
  strategy: 'rebase' | 'merge'
  gitOptions?: SubWorktreeGitOptions
}): Promise<SubWorktreeIntegrateOutcome> {
  const identityArgs = await resolveGitIdentityFallbackArgs(args.worktreePath, args.gitOptions)
  const command =
    args.strategy === 'merge'
      ? [...identityArgs, 'merge', '--no-edit', args.targetCommit]
      : [...identityArgs, 'rebase', args.targetCommit]
  try {
    await runSubWorktreeGit(args.worktreePath, command, args.gitOptions)
    const candidateCommit = await revParseCommit(args.worktreePath, 'HEAD', args.gitOptions)
    return { kind: 'integrated', candidateCommit }
  } catch (error) {
    const conflictFiles = await listUnmergedConflictFiles(args.worktreePath, args.gitOptions)
    const inProgress = await detectInProgressGitOperation(args.worktreePath, args.gitOptions)
    if (conflictFiles.length > 0 || inProgress !== null) {
      await abortInProgressGitOperation(args.worktreePath, args.gitOptions)
      return { kind: 'conflict', conflictFiles, reason: readGitErrorDetail(error) }
    }
    throw error
  }
}

export async function fastForwardGroupBranch(args: {
  groupWorktreePath: string
  groupBranch: string
  targetCommit: string
  gitOptions?: SubWorktreeGitOptions
}): Promise<string> {
  const checkedOut = await resolveCheckedOutBranch(args.groupWorktreePath, args.gitOptions)
  if (checkedOut !== args.groupBranch) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      `Group delivery worktree is on "${checkedOut ?? 'detached HEAD'}" instead of "${args.groupBranch}".`,
      {
        remediation: `Check out "${args.groupBranch}" in the group worktree before draining the merge queue.`,
        details: { expectedBranch: args.groupBranch, actualBranch: checkedOut ?? 'detached' }
      }
    )
  }
  if (!(await isWorktreeClean(args.groupWorktreePath, args.gitOptions))) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      `Group delivery worktree on "${args.groupBranch}" has uncommitted changes.`,
      {
        remediation: 'Commit or stash changes in the group worktree before merging sub-worktrees.',
        details: { groupBranch: args.groupBranch }
      }
    )
  }
  await runSubWorktreeGit(
    args.groupWorktreePath,
    ['merge', '--ff-only', args.targetCommit],
    args.gitOptions
  )
  return revParseCommit(args.groupWorktreePath, 'HEAD', args.gitOptions)
}

export async function resetSubWorktreeHard(
  worktreePath: string,
  commit: string,
  gitOptions?: SubWorktreeGitOptions
): Promise<void> {
  await abortInProgressGitOperation(worktreePath, gitOptions)
  await runSubWorktreeGit(worktreePath, ['reset', '--hard', commit], gitOptions)
}
