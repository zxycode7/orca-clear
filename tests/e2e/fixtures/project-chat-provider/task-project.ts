import { copyFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { runProcess } from '@orca/process-host'

export async function seedTaskProject(scratch: string) {
  const project = path.join(scratch, 'project')
  const provider = path.join(
    scratch,
    process.platform === 'win32' ? 'task-provider.cmd' : 'task-provider'
  )
  await mkdir(project)
  await writeFile(path.join(project, 'delivery.txt'), 'base\n')
  await writeFile(
    path.join(project, 'check.cjs'),
    "require('node:assert/strict').equal(require('node:fs').readFileSync('delivery.txt','utf8'),'target change\\nbuilder change\\n')"
  )
  for (const args of [
    ['init', '-q'],
    ['symbolic-ref', 'HEAD', 'refs/heads/main'],
    ['config', 'user.name', 'Orca fixture'],
    ['config', 'user.email', 'fixture@example.com'],
    ['config', 'commit.gpgSign', 'false'],
    ['config', 'core.hooksPath', path.join(scratch, 'no-hooks')],
    ['add', 'delivery.txt', 'check.cjs'],
    ['commit', '-qm', 'Base']
  ]) {
    const seeded = await runProcess({ program: 'git', args, cwd: project })
    if (seeded.code !== 0) {
      throw new Error(seeded.stderr)
    }
  }
  await writeFile(path.join(scratch, 'cli-path'), path.join(process.cwd(), 'out/cli/index.js'))
  await copyFile(
    path.join(process.cwd(), 'tests/e2e/fixtures/project-chat-provider/provider.cjs'),
    path.join(scratch, 'provider.cjs')
  )
  await writeFile(
    provider,
    process.platform === 'win32'
      ? '@echo off\r\nnode "%~dp0provider.cjs" %*\r\n'
      : '#!/bin/sh\nexec node "$(dirname "$0")/provider.cjs" "$@"\n',
    { mode: 0o755 }
  )
  return { project, provider }
}

export async function advanceTaskTarget(project: string) {
  await writeFile(path.join(project, 'delivery.txt'), 'target change\n')
  const advanced = await runProcess({
    program: 'git',
    args: ['commit', '-qam', 'Advance target branch'],
    cwd: project
  })
  if (advanced.code !== 0) {
    throw new Error(advanced.stderr)
  }
}
