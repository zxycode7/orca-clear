import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron as electron, expect } from '@playwright/test'
import { createElectronHomeIsolation } from '../../../../tests/e2e/desktop/electron-fixtures/electron-home-isolation.ts'

import { getElectronIsolatedKeychainArgs } from '../../../../tests/e2e/desktop/electron-fixtures/electron-launch-args.ts'

import { closeElectronAppForE2E } from '../../../../tests/e2e/desktop/electron-fixtures/electron-process-shutdown.ts'

const appDir = resolve(process.argv[2])
const executablePath =
  process.platform === 'darwin'
    ? join(appDir, 'Contents', 'MacOS', 'Orca Clear')
    : join(appDir, 'Orca Clear.exe')
const scratch = await mkdtemp(join(tmpdir(), 'orca-clear-install-'))
const project = join(scratch, 'project')
const userDataDir = join(scratch, 'profile')
const { env } = createElectronHomeIsolation({
  inheritedEnv: process.env,
  launchEnv: {},
  extraEnv: { ORCA_BACKGROUND_LAUNCH: '1', ORCA_E2E_HEADLESS: '1' },
  userDataDir
})

async function openInstalledApp() {
  const instance = await electron.launch({
    executablePath,
    args: getElectronIsolatedKeychainArgs(),
    env,
    timeout: 60_000
  })
  try {
    assert.equal(await instance.evaluate(({ app }) => app.isPackaged && app.name), 'Orca Clear')
    const page = await instance.firstWindow({ timeout: 60_000 })
    await page.waitForFunction(() => !!window.api?.runtime && !!document.querySelector('#root > *'))
    assert.equal(await page.evaluate(() => Boolean(window.__store)), false)
    const call = (method, params) =>
      page.evaluate(
        async (request) => {
          const answer = await window.api.runtime.call(request)
          if (!answer.ok) {
            throw new Error(`${request.method}: ${answer.error.message}`)
          }
          return answer.result
        },
        { method, params }
      )
    return { instance, page, call }
  } catch (error) {
    await closeElectronAppForE2E(instance, { cleanupDaemonsForUserDataDir: userDataDir })
    throw error
  }
}

const deadline = setTimeout(() => {
  console.error(
    'Installed desktop did not finish its restart and history verification within 150 seconds.'
  )
  process.exit(1)
}, 150_000)
let active
try {
  await mkdir(project)
  active = await openInstalledApp()
  console.log('Installed renderer ready')
  await expect(active.page.locator('[data-project-entry]')).toBeVisible()
  const { call } = active
  const { repo } = await call('repo.add', { path: project, kind: 'folder' })
  const { bot } = await call('bots.create', {
    name: 'Release worker',
    agent: 'codex',
    takingOver: true
  })
  const { group } = await call('bots.groups.create', {
    name: 'Release verification',
    projectId: repo.id,
    conversationKind: 'task',
    botIds: [bot.id],
    replyMode: { kind: 'mentions' }
  })
  const text = `Packaged history round trip ${randomUUID()}`
  await call('bots.groups.send', {
    groupId: group.id,
    revision: group.revision,
    messageId: randomUUID(),
    text
  })
  console.log('Created group and posted its message')
  const { worktrees } = await call('worktree.list', { repo: `id:${repo.id}` })
  assert.ok(worktrees[0]?.id, 'The folder must have an addressable workspace')
  const { terminal } = await call('terminal.create', {
    worktree: `id:${worktrees[0].id}`,
    presentation: 'background',
    command: 'node -p "12345 * 6789"',
    startupCommandDelivery: 'shell-ready'
  })
  await expect
    .poll(
      async () =>
        JSON.stringify(await call('terminal.read', { terminal: terminal.handle, limit: 80 })),
      {
        timeout: 45_000
      }
    )
    .toContain(String(12345 * 6789))
  console.log('Read calculated result from the installed PTY')
  await call('terminal.close', { terminal: terminal.handle })
  await closeElectronAppForE2E(active.instance, { cleanupDaemonsForUserDataDir: userDataDir })
  active = undefined
  active = await openInstalledApp()
  await active.page
    .locator('[data-project-entry]')
    .getByRole('button')
    .filter({ hasText: project })
    .click()
  await expect(active.page.locator('[data-bot-group]:visible')).toHaveAttribute(
    'data-bot-group',
    group.id
  )
  const history = await active.call('bots.groups.history', { groupId: group.id, query: text })
  assert.equal(history.entries.filter((entry) => entry.text === text).length, 1)
  console.log(
    'Installed desktop, project, bot, group, PTY command and indexed message after restart passed.'
  )
} finally {
  if (active) {
    await closeElectronAppForE2E(active.instance, { cleanupDaemonsForUserDataDir: userDataDir })
  }
  await rm(scratch, { force: true, recursive: true, maxRetries: 12, retryDelay: 250 })
  clearTimeout(deadline)
}
