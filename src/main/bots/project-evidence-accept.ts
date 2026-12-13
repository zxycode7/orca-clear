import type { BotGroup } from '../../shared/bots/bot-group'
import type { BotTaskFolderChange } from '../../shared/bots/bot-task-workspace'
import type {
  BotGroupEvidenceAcceptParams,
  EvidenceBundle
} from '../../shared/bots/evidence-bundle'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readChatProject } from './bot-chat-project'
import { applySelectedTaskChange, taskFolderChanges } from './bot-task-workspace'

export type EvidenceGitAcceptResult = {
  mergedCommit: string
  targetBranch?: string
}

export type EvidenceFolderAcceptResult = {
  appliedFiles: string[]
}

const FALLBACK_MERGE_USER_NAME = 'Orca Evidence Accept'
const FALLBACK_MERGE_USER_EMAIL = 'orca-evidence@local'

async function revParseHeadCommit(cwd: string): Promise<string> {
  const { stdout } = await gitExecFileAsync(['rev-parse', '--verify', 'HEAD^{commit}'], { cwd })
  return stdout.trim()
}

async function resolveCurrentBranch(cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await gitExecFileAsync(['symbolic-ref', '--short', 'HEAD'], { cwd })
    return stdout.trim() || undefined
  } catch {
    return undefined
  }
}

async function resolveGitIdentityArgs(cwd: string): Promise<string[]> {
  const readConfig = (key: string) =>
    gitExecFileAsync(['config', '--get', key], { cwd })
      .then((result) => result.stdout.trim())
      .catch(() => '')
  const [name, email] = await Promise.all([readConfig('user.name'), readConfig('user.email')])
  return [
    ...(name ? [] : ['-c', `user.name=${FALLBACK_MERGE_USER_NAME}`]),
    ...(email ? [] : ['-c', `user.email=${FALLBACK_MERGE_USER_EMAIL}`])
  ]
}

export async function acceptEvidenceGitDelivery(args: {
  runtime: OrcaRuntimeService
  group: BotGroup
  bundle: EvidenceBundle
  targetBranch?: string
}): Promise<EvidenceGitAcceptResult> {
  const workspace = args.group.taskWorkspace
  if (workspace?.kind !== 'git') {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      'This group does not have a Git task workspace matching the evidence bundle.'
    )
  }

  const headCommit = await revParseHeadCommit(workspace.path)
  if (args.bundle.commitSha && headCommit !== args.bundle.commitSha) {
    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      'Task workspace HEAD no longer matches the verified evidence bundle commit.',
      {
        remediation: 'Re-run verification and assemble a fresh evidence bundle before accepting.',
        details: { expectedCommit: args.bundle.commitSha, actualCommit: headCommit }
      }
    )
  }

  const repo = await readChatProject(args.runtime, args.group)
  const statusResult = await gitExecFileAsync(['status', '--porcelain=v1', '-z'], {
    cwd: repo.path
  })
  if (statusResult.stdout.length > 0) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      'Target repository has uncommitted changes.',
      {
        remediation:
          'Commit or stash local changes in the target repository before merging this evidence bundle.'
      }
    )
  }

  const checkedOutBranch = await resolveCurrentBranch(repo.path)
  if (args.targetBranch && checkedOutBranch !== args.targetBranch) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      `Target repository is on "${checkedOutBranch ?? 'detached HEAD'}" instead of "${args.targetBranch}".`,
      {
        remediation: `Check out "${args.targetBranch}" in the target repository and retry acceptance.`,
        details: {
          expectedBranch: args.targetBranch,
          actualBranch: checkedOutBranch ?? 'detached'
        }
      }
    )
  }

  const targetCommit = args.bundle.commitSha ?? headCommit
  const identityArgs = await resolveGitIdentityArgs(repo.path)
  try {
    await gitExecFileAsync([...identityArgs, 'merge', '--no-edit', targetCommit], {
      cwd: repo.path
    })
  } catch (error) {
    const conflictOut = await gitExecFileAsync(['diff', '--name-only', '--diff-filter=U', '-z'], {
      cwd: repo.path
    })
      .then((result) => result.stdout)
      .catch(() => '')
    const conflictFiles = conflictOut.split('\0').filter(Boolean)
    await gitExecFileAsync(['merge', '--abort'], { cwd: repo.path }).catch(() => undefined)
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      conflictFiles.length > 0
        ? `Merging this evidence bundle conflicted in ${conflictFiles.length} file${conflictFiles.length === 1 ? '' : 's'}.`
        : 'Git merge failed while accepting this evidence bundle.',
      {
        remediation:
          'Rebase or resolve conflicts in the task worktree, re-run verification gates, and accept again.',
        details: { conflictCount: conflictFiles.length },
        cause: error
      }
    )
  }

  const mergedCommit = await revParseHeadCommit(repo.path)
  return {
    mergedCommit,
    ...(checkedOutBranch ? { targetBranch: checkedOutBranch } : {})
  }
}

async function collectAllFolderChanges(
  runtime: OrcaRuntimeService,
  group: BotGroup
): Promise<BotTaskFolderChange[]> {
  const collected: BotTaskFolderChange[] = []
  let cursor: string | undefined
  while (true) {
    const page = await taskFolderChanges(runtime, group.id, group.taskWorkspace, cursor)
    collected.push(...page.changes)
    if (!page.nextCursor) {
      break
    }
    cursor = page.nextCursor
  }
  return collected
}

export async function acceptEvidenceFolderDelivery(args: {
  runtime: OrcaRuntimeService
  group: BotGroup
  paths?: BotGroupEvidenceAcceptParams['paths']
}): Promise<EvidenceFolderAcceptResult> {
  const workspace = args.group.taskWorkspace
  if (workspace?.kind !== 'folder') {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      'This group does not have a folder task workspace matching the evidence bundle.'
    )
  }

  if (args.paths?.length) {
    const appliedFiles: string[] = []
    for (const item of args.paths) {
      await applySelectedTaskChange(
        args.runtime,
        args.group.id,
        workspace,
        item.path,
        item.revision
      )
      appliedFiles.push(item.path)
    }
    return { appliedFiles }
  }

  const changes = await collectAllFolderChanges(args.runtime, args.group)
  const conflicting = changes.filter((change) => change.conflict || !change.applyRevision)
  if (conflicting.length > 0) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      `Folder workspace has ${conflicting.length} conflicting file${conflicting.length === 1 ? '' : 's'} that cannot be auto-applied.`,
      {
        remediation:
          'Review conflicting folder changes individually and apply selected files after reconciling edits.',
        details: { conflictCount: conflicting.length }
      }
    )
  }

  const appliedFiles: string[] = []
  for (const change of changes) {
    if (!change.applyRevision) {
      continue
    }
    await applySelectedTaskChange(
      args.runtime,
      args.group.id,
      workspace,
      change.path,
      change.applyRevision
    )
    appliedFiles.push(change.path)
  }
  return { appliedFiles }
}
