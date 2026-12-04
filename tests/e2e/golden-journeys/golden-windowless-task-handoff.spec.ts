import { expect, test, type ElectronApplication, type Page } from '@stablyai/playwright-test'
import { randomUUID } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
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
      async ({ project, provider }) => {
        await window.__store!.getState().updateSettings({ agentCmdOverrides: { codex: provider } })
        const repo = await window.api.repos.add({ path: project, kind: 'folder' })
        if ('error' in repo) {
          throw new Error(repo.error)
        }
        return repo.repo.id
      },
      { project, provider }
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
    await rpc(page, 'bots.groups.send', {
      groupId: group.id,
      revision: group.revision,
      messageId: randomUUID(),
      text: 'Prepare the windowless fixture plan.'
    })
    await expect
      .poll(() => readFile(path.join(scratch, 'steps'), 'utf8').catch(() => ''), {
        timeout: 30_000
      })
      .toContain('planner-started')
    const dbFile = path.join(
      await app.evaluate(({ app }) => app.getPath('userData')),
      'orchestration.db'
    )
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
        'Windowless delivery finished.',
        'Final handoff confirmed.'
      ])
    expect(await readFile(path.join(scratch, 'steps'), 'utf8')).toContain('builder-read-original')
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
    } finally {
      db.close()
    }
  } finally {
    await writeFile(path.join(scratch, 'continue'), '')
    await session.dispose(app)
    await rm(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
})
