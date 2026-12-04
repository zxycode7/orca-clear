import { expect, test, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import { runProcess } from '@orca/process-host'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { quoteProjectReview } from './project-chat-review-journey'
import { verifyProjectChatTerminal } from './project-chat-terminal-journey'
import { createRestartSession } from '../desktop/electron-fixtures/orca-restart'

async function rpc(page: Page, method: string, params: Record<string, unknown>) {
  return page.evaluate(
    async (request) => {
      const response = await window.api.runtime.call(request)
      if (!response.ok) {
        throw new Error(response.error.message)
      }
      return response.result
    },
    { method, params }
  )
}

test('@golden finishes the next project assignment with no window or phone connected', async () => {
  const info = test.info()
  const scratch = await mkdtemp(path.join(tmpdir(), 'orca-task-handoff-'))
  const project = path.join(scratch, 'project')
  const provider = path.join(
    scratch,
    process.platform === 'win32' ? 'task-provider.cmd' : 'task-provider'
  )
  const session = createRestartSession(info, { ORCA_BACKGROUND_LAUNCH: '1' })
  let app: ElectronApplication | undefined
  try {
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
    const launch = await session.launch()
    app = launch.app
    const page = launch.page
    await page.waitForFunction(() => window.__store?.getState().hydrationSucceeded === true)
    const projectId = await page.evaluate(
      async ({ project, provider, worker }) => {
        await window.__store!.getState().updateSettings({
          uiLanguage: 'en',
          agentCmdOverrides: { codex: provider, claude: worker },
          nativeChatProviders: { claude: false }
        })
        const repo = await window.api.repos.add({ path: project, kind: 'git' })
        if ('error' in repo) {
          throw new Error(repo.error)
        }
        return repo.repo.id
      },
      {
        project,
        provider,
        worker: path.join(
          process.cwd(),
          'tests',
          'e2e',
          'fixtures',
          'golden-stub-agent',
          process.platform === 'win32' ? 'claude.cmd' : 'claude'
        )
      }
    )
    const ids: string[] = []
    for (const name of ['Planner', 'Builder']) {
      const result = await rpc(page, 'bots.create', { name, agent: 'codex', takingOver: true })
      ids.push(z.object({ bot: z.object({ id: z.string() }) }).parse(result).bot.id)
    }
    const { group } = z.object({ group: z.object({ id: z.string(), revision: z.number() }) }).parse(
      await rpc(page, 'bots.groups.create', {
        projectId,
        conversationKind: 'task',
        name: 'Windowless handoff',
        botIds: ids,
        memberProfiles: [{ botId: ids[0], readOnly: true }],
        replyMode: { kind: 'bot', botId: ids[0] }
      })
    )
    const dbFile = path.join(
      await app.evaluate(({ app }) => app.getPath('userData')),
      'orchestration.db'
    )
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('suspend')
    })
    const originalId = randomUUID()
    await rpc(page, 'bots.groups.send', {
      groupId: group.id,
      revision: group.revision,
      messageId: originalId,
      text: 'Prepare the windowless fixture plan.'
    })
    const held = new DatabaseSync(dbFile, { readOnly: true })
    try {
      expect(
        held.prepare('SELECT state FROM project_task_runs WHERE group_id=?').all(group.id)
      ).toEqual([{ state: 'pending' }])
    } finally {
      held.close()
    }
    await app.evaluate(({ powerMonitor }) => {
      powerMonitor.emit('resume')
    })
    await expect
      .poll(() => readFile(path.join(scratch, 'steps'), 'utf8').catch(() => ''), {
        timeout: 30_000
      })
      .toContain('planner-started')
    await app.evaluate(({ BrowserWindow }) => {
      const windows = BrowserWindow.getAllWindows()
      if (windows.some((window) => window.isVisible() || window.isFocused())) {
        throw new Error('A fixture window became visible.')
      }
      for (const window of windows) {
        window.close()
      }
    })
    await expect
      .poll(() => app!.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
      .toBe(0)
    await writeFile(path.join(scratch, 'continue'), '')
    await expect
      .poll(() => readFile(path.join(scratch, 'steps'), 'utf8'), { timeout: 45_000 })
      .toContain('builder-committed')
    await writeFile(path.join(project, 'delivery.txt'), 'target change\n')
    const advanced = await runProcess({
      program: 'git',
      args: ['commit', '-qam', 'Advance target branch'],
      cwd: project
    })
    expect(advanced.code).toBe(0)
    await writeFile(path.join(scratch, 'integrate'), '')
    // Read the public facts at rest without reconnecting a client or waking the dispatcher.
    await expect
      .poll(
        () => {
          const db = new DatabaseSync(dbFile, { readOnly: true })
          try {
            const replies = db
              .prepare(`SELECT json_extract(t.value,'$.reply') AS reply FROM bot_group_messages m,json_each(m.record,'$.turns') t
          WHERE m.group_id=? AND json_type(t.value,'$.reply')='text' ORDER BY m.sequence`)
              .all(group.id)
            return replies.map((row) => row.reply)
          } finally {
            db.close()
          }
        },
        { timeout: 45_000 }
      )
      .toEqual([
        '@Builder Execute the windowless fixture plan.',
        `Windowless delivery finished. [Original request](#orca-message-${originalId})`,
        'Final handoff confirmed.'
      ])
    expect(await readFile(path.join(scratch, 'steps'), 'utf8')).toContain('builder-read-original')
    let commit: string
    const db = new DatabaseSync(dbFile, { readOnly: true })
    try {
      const turns = db
        .prepare(`SELECT json_extract(t.value,'$.workspace.path') AS path
        FROM bot_group_messages m,json_each(m.record,'$.turns') t WHERE group_id=? ORDER BY sequence`)
        .all(group.id)
      expect(turns).toHaveLength(3)
      expect(await realpath(String(turns[0]?.path))).toBe(await realpath(project))
      expect(turns[1]?.path).toEqual(expect.any(String))
      expect(turns[1]?.path).not.toBe(turns[0]?.path)
      expect(turns[2]?.path).toBe(turns[1]?.path)
      const receipts = db
        .prepare(
          "SELECT json_extract(record,'$.deliveryCommit') AS sha FROM bot_group_messages WHERE group_id=? AND json_type(record,'$.deliveryCommit')='text'"
        )
        .all(group.id)
      expect(receipts).toHaveLength(1)
      commit = z
        .string()
        .regex(/^[0-9a-f]{40}$/)
        .parse(receipts[0]?.sha)
    } finally {
      db.close()
    }
    expect(await readFile(path.join(project, 'delivery.txt'), 'utf8')).toBe('target change\n')
    await session.close(app)
    app = undefined
    const restored = await session.launch()
    await restored.page.setViewportSize({ width: 1024, height: 768 })
    app = restored.app
    const chats = restored.page.getByRole('region', { name: 'Project chats' })
    await chats.getByText('Windowless handoff', { exact: true }).first().click()
    const room = restored.page.locator('[data-bot-group]:visible')
    await room.getByRole('link', { name: 'Original request' }).click()
    await expect(
      restored.page
        .getByRole('dialog')
        .getByRole('article')
        .filter({ hasText: 'Prepare the windowless fixture plan.' })
    ).toBeVisible()
    await restored.page.keyboard.press('Escape')
    await room.getByRole('button', { name: `Review commit ${commit.slice(0, 12)}` }).click()
    await expect(
      restored.page
        .locator('[data-combined-diff-section-row]')
        .filter({ hasText: 'delivery.txt' })
        .first()
    ).toBeVisible()
    await quoteProjectReview(restored.page, group.id, commit)
    await verifyProjectChatTerminal(restored.page, group.id, scratch)
  } finally {
    await writeFile(path.join(scratch, 'continue'), '')
    await writeFile(path.join(scratch, 'integrate'), '')
    await session.dispose(app)
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
})
