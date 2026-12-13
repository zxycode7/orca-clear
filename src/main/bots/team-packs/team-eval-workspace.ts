import { cp, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { runProcess } from '@orca/process-host'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'

export type IsolatedEvalWorkspace = {
  workspacePath: string
  mode: 'git-worktree' | 'folder-copy'
  cleanup: () => Promise<void>
}

const SKIPPED_COPY_ENTRIES = new Set(['.git', '.DS_Store'])

async function runGitCommand(cwd: string, args: string[], timeoutMs = 30_000) {
  return runProcess(
    {
      program: 'git',
      args,
      cwd,
      timeoutMs,
      maxOutputBytes: 64 * 1024,
      terminationBarrier: true
    },
    'tail'
  )
}

async function detectGitWorktreeCapable(
  projectDir: string,
  baseRef: string | undefined
): Promise<{ useGitWorktree: boolean; resolvedRef?: string }> {
  const inside = await runGitCommand(projectDir, ['rev-parse', '--is-inside-work-tree']).catch(
    () => null
  )
  if (!inside || inside.code !== 0 || inside.stdout.trim() !== 'true') {
    if (baseRef) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_CONFLICT',
        `Eval case specifies baseRef "${baseRef}", but "${projectDir}" is not a Git repository.`
      )
    }
    return { useGitWorktree: false }
  }

  const targetRef = baseRef ?? 'HEAD'
  const verified = await runGitCommand(projectDir, [
    'rev-parse',
    '--verify',
    `${targetRef}^{commit}`
  ]).catch(() => null)
  if (!verified || verified.code !== 0) {
    if (baseRef) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_CONFLICT',
        `Eval baseRef "${baseRef}" could not be resolved in "${projectDir}".`
      )
    }
    return { useGitWorktree: false }
  }
  return { useGitWorktree: true, resolvedRef: verified.stdout.trim() }
}

/** Creates a disposable isolated workspace (git worktree or folder copy) without touching projectDir. */
export async function createIsolatedEvalWorkspace(
  projectDirInput: string,
  baseRef?: string
): Promise<IsolatedEvalWorkspace> {
  const projectDir = resolve(projectDirInput)
  const info = await stat(projectDir).catch(() => null)
  if (!info?.isDirectory()) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Eval project directory does not exist: ${projectDir}`
    )
  }

  const tempContainer = await mkdtemp(join(tmpdir(), 'orca-team-eval-'))
  const workspacePath = join(tempContainer, 'workspace')

  try {
    const gitState = await detectGitWorktreeCapable(projectDir, baseRef)
    if (gitState.useGitWorktree && gitState.resolvedRef) {
      const added = await runGitCommand(projectDir, [
        'worktree',
        'add',
        '--detach',
        workspacePath,
        gitState.resolvedRef
      ])
      if (added.code !== 0) {
        throw new OrcaDiagnosticError(
          'E_WORKSPACE_CONFLICT',
          `Failed to create isolated git worktree for eval: ${added.stderr.trim() || 'git worktree add failed'}`
        )
      }
      return {
        workspacePath,
        mode: 'git-worktree',
        cleanup: async () => {
          await runGitCommand(projectDir, ['worktree', 'remove', '--force', workspacePath]).catch(
            () => undefined
          )
          await rm(tempContainer, { recursive: true, force: true }).catch(() => undefined)
        }
      }
    }

    await cp(projectDir, workspacePath, {
      recursive: true,
      dereference: false,
      filter: (sourcePath) => {
        if (resolve(sourcePath) === projectDir) {
          return true
        }
        return !SKIPPED_COPY_ENTRIES.has(basename(sourcePath))
      }
    })

    return {
      workspacePath,
      mode: 'folder-copy',
      cleanup: async () => {
        await rm(tempContainer, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  } catch (error) {
    await rm(tempContainer, { recursive: true, force: true }).catch(() => undefined)
    throw error
  }
}
