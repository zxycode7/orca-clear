import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, normalize, resolve } from 'node:path'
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
    await page.setViewportSize({ width: 1100, height: 760 })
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
  const { call } = active
  await active.instance.evaluate(({ dialog }, directory) => {
    const original = dialog.showOpenDialog
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original
      return { canceled: false, filePaths: [directory] }
    }
  }, project)
  await active.page.locator('[data-project-entry] header button').click()
  const selectedFolder = (page) =>
    page.locator('[data-has-project] [role="combobox"]').getAttribute('title')
  await expect(active.page.locator('[data-has-project] [role="combobox"]')).toBeVisible()
  const { repos } = await call('repo.list', {})
  const repo = repos.find((item) => item.displayName === 'project')
  assert.ok(repo, 'Selecting the project must register its working directory')
  assert.equal(await realpath(repo.path), await realpath(project))
  await expect.poll(() => selectedFolder(active.page)).toContain(normalize(repo.path))
  const { bot } = await call('bots.create', {
    name: 'Release worker',
    agent: 'codex',
    takingOver: true
  })
  await assert.rejects(call('bots.session.start', { botId: bot.id }), /project/i)
  const direct = () =>
    call('bots.groups.create', {
      name: bot.name,
      projectId: repo.id,
      conversationKind: 'direct',
      botIds: [bot.id],
      reuseDirect: true,
      clientMutationId: randomUUID()
    })
  const [firstDirect, secondDirect] = await Promise.all([direct(), direct()])
  assert.equal(firstDirect.group.id, secondDirect.group.id)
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
  await expect.poll(() => selectedFolder(active.page)).toContain(normalize(repo.path))
  await active.page
    .locator('[data-messenger-directory]')
    .getByRole('button', { name: /Release verification/ })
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
