import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readAgendaArtifactLog, resolveWorkspaceScopedPath } from './project-agenda-artifacts'
import { runItemVerificationGates, runVerificationGate } from './project-agenda-gate-runner'

const tempDirs: string[] = []

async function makeTempSandbox() {
  const root = await mkdtemp(join(tmpdir(), 'orca-gate-runner-'))
  tempDirs.push(root)
  const workspace = join(root, 'workspace')
  const userData = join(root, 'user-data')
  await mkdir(workspace, { recursive: true })
  await mkdir(userData, { recursive: true })
  return { root, workspace, userData }
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('project-agenda-gate-runner', () => {
  it('runs passing and failing command gates, captures logs, and enforces timeouts', async () => {
    const { workspace, userData } = await makeTempSandbox()

    const passed = await runVerificationGate({
      gate: {
        id: 'cmd-pass',
        kind: 'command',
        label: 'Echo ok',
        command: 'echo "gate passed cleanly"',
        timeoutMs: 10_000,
        required: true
      },
      attempt: 1,
      workspacePath: workspace,
      groupId: 'room-1',
      planId: 'plan:1',
      itemId: 'item-1',
      artifactBaseDir: userData
    })
    expect(passed.receipt.status).toBe('passed')
    expect(passed.receipt.exitCode).toBe(0)
    expect(passed.receipt.logArtifactPath).toBeTruthy()
    const passLog = await readAgendaArtifactLog(passed.receipt.logArtifactPath!, {
      artifactBaseDir: userData
    })
    expect(passLog).toContain('gate passed cleanly')

    const failed = await runVerificationGate({
      gate: {
        id: 'cmd-fail',
        kind: 'command',
        label: 'Fail check',
        command: 'echo "boom failure" >&2 && exit 3',
        timeoutMs: 10_000,
        required: true
      },
      attempt: 1,
      workspacePath: workspace,
      groupId: 'room-1',
      planId: 'plan:1',
      itemId: 'item-1',
      artifactBaseDir: userData
    })
    expect(failed.receipt.status).toBe('failed')
    expect(failed.receipt.exitCode).toBe(3)
    expect(failed.receipt.summary).toContain('boom failure')
    expect(failed.errorCode).toBe('E_GATE_FAILED')

    const timedOut = await runVerificationGate({
      gate: {
        id: 'cmd-timeout',
        kind: 'command',
        label: 'Slow check',
        command: 'sleep 5',
        timeoutMs: 1_000,
        required: true
      },
      attempt: 1,
      workspacePath: workspace,
      groupId: 'room-1',
      planId: 'plan:1',
      itemId: 'item-1',
      artifactBaseDir: userData
    })
    expect(timedOut.receipt.status).toBe('timed-out')
    expect(timedOut.errorCode).toBe('E_GATE_TIMEOUT')
  })

  it('evaluates file-exists, schema-check, and visual-check gates and rejects boundary escapes', async () => {
    const { root, workspace, userData } = await makeTempSandbox()
    await writeFile(join(root, 'outside.txt'), 'secret', 'utf8')
    await symlink(join(root, 'outside.txt'), join(workspace, 'escape-link.txt'))
    await writeFile(
      join(workspace, 'schema.json'),
      JSON.stringify({
        type: 'object',
        required: ['version', 'items'],
        properties: {
          version: { type: 'integer', minimum: 1 },
          items: { type: 'array', minItems: 1 }
        }
      }),
      'utf8'
    )
    await writeFile(
      join(workspace, 'data.json'),
      JSON.stringify({ version: 2, items: ['a'] }),
      'utf8'
    )
    await writeFile(
      join(workspace, 'shot.png'),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    )

    await expect(resolveWorkspaceScopedPath(workspace, '../outside.txt')).rejects.toMatchObject({
      code: 'E_WORKSPACE_BOUNDARY'
    })
    await expect(resolveWorkspaceScopedPath(workspace, 'escape-link.txt')).rejects.toMatchObject({
      code: 'E_WORKSPACE_BOUNDARY'
    })

    const result = await runItemVerificationGates({
      gates: [
        {
          id: 'f1',
          kind: 'file-exists',
          label: 'Data exists',
          targetPath: 'data.json',
          timeoutMs: 5_000,
          required: true
        },
        {
          id: 's1',
          kind: 'schema-check',
          label: 'Data schema',
          targetPath: 'data.json',
          schemaPath: 'schema.json',
          timeoutMs: 5_000,
          required: true
        },
        {
          id: 'v1',
          kind: 'visual-check',
          label: 'Shot png',
          targetPath: 'shot.png',
          timeoutMs: 5_000,
          required: true
        },
        {
          id: 'escape',
          kind: 'file-exists',
          label: 'Symlink escape',
          targetPath: 'escape-link.txt',
          timeoutMs: 5_000,
          required: false
        }
      ],
      attempt: 1,
      workspacePath: workspace,
      groupId: 'room-1',
      planId: 'plan-1',
      itemId: 'item-1',
      artifactBaseDir: userData
    })

    expect(result.allRequiredPassed).toBe(true)
    expect(result.receipts.map((r) => [r.gateId, r.status])).toEqual([
      ['f1', 'passed'],
      ['s1', 'passed'],
      ['v1', 'passed'],
      ['escape', 'failed']
    ])
    expect(result.receipts[3].summary).toContain('E_WORKSPACE_BOUNDARY')
  })

  it('caps overly large gate logs cleanly on disk', async () => {
    const { workspace, userData } = await makeTempSandbox()
    const outcome = await runVerificationGate({
      gate: {
        id: 'noisy',
        kind: 'command',
        label: 'Noisy',
        command: 'node -e "console.log(\'A\'.repeat(4000))"',
        timeoutMs: 10_000,
        required: true
      },
      attempt: 1,
      workspacePath: workspace,
      groupId: 'room-1',
      planId: 'plan-1',
      itemId: 'item-1',
      artifactBaseDir: userData,
      maxLogBytes: 512
    })
    expect(outcome.receipt.status).toBe('passed')
    const log = await readAgendaArtifactLog(outcome.receipt.logArtifactPath!, {
      artifactBaseDir: userData
    })
    expect(Buffer.byteLength(log, 'utf8')).toBeLessThanOrEqual(640)
    expect(log).toContain('truncated')
  })
})
