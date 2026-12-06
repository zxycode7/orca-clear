import { getEffectiveKeybindingsForAction } from '../../../src/shared/keybindings/effective'
import { z } from 'zod'
import path from 'node:path'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { seedTaskProject } from '../fixtures/project-chat-provider/task-project'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'
import { displayedChatProjectPath, selectChatProject } from './project-chat-project-journey'

test('@golden opens a project before a conversation and keeps same-name projects, contacts and drafts correctly routed', async ({
  orcaPage: page,
  electronApp
}) => {
  // Windows CI schedules the hidden renderer at 1 Hz across three project selections and two chat creations.
  test.slow(
    process.platform === 'win32',
    'This journey makes repeated selections in a hidden Windows renderer.'
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  const fixtureHome = await electronApp.evaluate(() => process.env.ORCA_E2E_HOME_DIR)
  if (!fixtureHome) {
    throw new Error('The project journey requires its isolated home.')
  }
  const scratch = await mkdtemp(path.join(fixtureHome, 'orca-messenger-'))
  const first = path.join(scratch, 'north', 'Studio')
  const second = path.join(scratch, 'south', 'Studio')
  await Promise.all([mkdir(first, { recursive: true }), mkdir(second, { recursive: true })])
  await waitForSessionReady(page)
  const ids = await page.evaluate(
    async ([first, second]) => {
      const store = window.__store!
      await store.getState().updateSettings({ uiLanguage: 'en' })
      const repos: string[] = []
      for (const root of [first, second]) {
        const added = await window.api.repos.add({
          path: root,
          kind: 'folder',
          displayName: 'Studio'
        })
        if ('error' in added) {
          throw new Error(added.error)
        }
        repos.push(added.repo.id)
      }
      const bot = await window.api.runtime.call({
        method: 'bots.create',
        params: { name: 'Rowan', agent: 'codex', takingOver: true }
      })
      if (!bot.ok) {
        throw new Error(bot.error.message)
      }
      await store.getState().fetchRepos({ runtimeEnvironmentId: null })
      store.getState().setActiveView('messages')
      return repos
    },
    [first, second]
  )
  const entry = page.locator('[data-project-entry]')
  await expect(entry.getByRole('button').filter({ hasText: 'Studio' })).toHaveCount(2)
  await expect(page.getByRole('button', { name: 'New group chat', exact: true })).toHaveCount(0)
  const picked = path.join(scratch, 'picked-folder')
  await mkdir(picked)
  await electronApp.evaluate(({ dialog }, root) => {
    const original = dialog.showOpenDialog
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original
      return { canceled: false, filePaths: [root] }
    }
  }, picked)
  await entry.getByRole('button', { name: 'Open a project folder' }).click()
  await expect(page.getByRole('combobox', { name: 'Select chat project' })).toContainText(
    'picked-folder'
  )
  await expect
    .poll(() => page.getByRole('combobox', { name: 'Select chat project' }).getAttribute('title'))
    .toContain(await displayedChatProjectPath(page, picked))
  await selectChatProject(page, first)
  await page.getByRole('button', { name: 'Contacts', exact: true }).click()
  await page
    .getByRole('region', { name: 'Contacts' })
    .getByRole('button', { name: 'Rowan' })
    .click()
  await page.getByRole('button', { name: 'Edit profile', exact: true }).click()
  const profile = page.getByRole('dialog')
  await profile
    .getByRole('textbox', { name: 'Role and responsibilities' })
    .fill('Reviews briefs and delivery dates.')
  await profile.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(
    page.getByRole('main').getByText('Reviews briefs and delivery dates.', { exact: true })
  ).toBeVisible()
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  const room = page.locator('[data-bot-group]:visible')
  const editor = room.locator('[contenteditable=true]').last()
  await editor.fill('Keep this draft in the north project.')
  const firstRoom = await room.getAttribute('data-bot-group')
  const directory = page.getByRole('region', { name: 'Project chats' })
  await directory.getByRole('button', { name: 'New group chat', exact: true }).click()
  const northDialog = page.getByRole('dialog')
  await northDialog.getByLabel('Group name').fill('North notes')
  await northDialog.getByRole('checkbox', { name: 'Rowan' }).click()
  await northDialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(
    room.getByRole('heading', { name: 'North notes', exact: true }).first()
  ).toBeVisible()
  await expect(directory.getByRole('button', { name: /Draft.*Keep this draft/ })).toBeVisible()
  await directory.getByRole('button', { name: 'Direct chat', exact: true }).click()
  await expect(directory.getByRole('button', { name: /North notes/ })).toHaveCount(0)
  const search = directory.getByRole('searchbox')
  const overrides = await page.evaluate(() => window.__store!.getState().keybindings)
  const [binding] = getEffectiveKeybindingsForAction(
    'worktree.palette',
    process.platform,
    overrides
  )
  const chord = binding
    .split('+')
    .map((key) =>
      key === 'Mod'
        ? process.platform === 'darwin'
          ? 'Meta'
          : 'Control'
        : key.length === 1
          ? key.toLowerCase()
          : key
    )
    .join('+')
  await page.keyboard.press(chord)
  await expect(search).toBeFocused()
  await search.fill('Rowan')
  await search.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(editor).toHaveText('Keep this draft in the north project.')
  await page.getByRole('button', { name: 'Working folder', exact: true }).click()
  await expect(
    page.getByText(await displayedChatProjectPath(page, first), { exact: true })
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await selectChatProject(page, second)
  const list = page.getByRole('region', { name: 'Project chats' })
  await expect(list.getByRole('button', { name: /Rowan/ })).toHaveCount(0)
  await list.getByRole('button', { name: 'New group chat', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Group name').fill('South review')
  await dialog.getByRole('checkbox', { name: 'Rowan' }).click()
  await expect(dialog.getByRole('combobox', { name: 'Lead contact' })).toContainText('Rowan')
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(
    room.getByRole('heading', { name: 'South review', exact: true }).first()
  ).toBeVisible()
  await expect(editor).toHaveText('')
  const secondRoom = await room.getAttribute('data-bot-group')
  const records = await page.evaluate(
    async ([a, b]) => {
      const result: unknown[] = []
      for (const groupId of [a, b]) {
        const answer = await window.api.runtime.call({
          method: 'bots.groups.read',
          params: { groupId }
        })
        if (!answer.ok) {
          throw new Error(answer.error.message)
        }
        result.push(answer.result)
      }
      return result
    },
    [firstRoom, secondRoom]
  )
  const bound = z
    .array(z.object({ group: z.object({ projectId: z.string(), conversationKind: z.string() }) }))
    .parse(records)
  expect(bound.map(({ group }) => [group.projectId, group.conversationKind])).toEqual([
    [ids[0], 'direct'],
    [ids[1], 'task']
  ])
  await editor.fill('Review the boundary before editing.')
  const rail = page.locator('[data-messenger-rail]')
  await rail.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByRole('switch', { name: 'Fold long bot replies' })).toBeVisible()
  await rail.getByRole('button', { name: 'Messages' }).click()
  await expect(editor).toHaveText('Review the boundary before editing.')
  await room.getByRole('button', { name: 'Files', exact: true }).click()
  await expect(
    page.locator('.messenger-workspace-heading').getByRole('heading', { name: 'South review' })
  ).toBeVisible()
  await expect(directory).toBeVisible()
  await expect
    .poll(() => page.evaluate(() => window.__store?.getState().activeWorktreeId))
    .toContain(ids[1])
  await rail.getByRole('button', { name: 'Messages' }).click()
  await expect(room).toHaveAttribute('data-bot-group', secondRoom!)
  await expect(editor).toHaveText('Review the boundary before editing.')
  await selectChatProject(page, first)
  await expect(editor).toHaveText('Keep this draft in the north project.')
})

test('@golden a group member can report on another member before its write assignment finishes', async ({
  orcaPage: page,
  electronApp
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const home = await electronApp.evaluate(() => process.env.ORCA_E2E_HOME_DIR)
  if (!home) {
    throw new Error('Missing isolated home')
  }
  const scratch = await mkdtemp(path.join(home, 'concurrent-room-'))
  const { project, provider } = await seedTaskProject(scratch)
  await waitForSessionReady(page)
  try {
    const setup = await page.evaluate(
      async ({ project, provider }) => {
        const state = window.__store!.getState()
        await state.updateSettings({ uiLanguage: 'en', agentCmdOverrides: { codex: provider } })
        const repo = await window.api.repos.add({ path: project, kind: 'git' })
        if ('error' in repo) {
          throw new Error(repo.error)
        }
        const created: unknown[] = []
        for (const name of ['Planner', 'Builder']) {
          const result = await window.api.runtime.call({
            method: 'bots.create',
            params: { name, agent: 'codex', takingOver: true }
          })
          if (!result.ok) {
            throw new Error(result.error.message)
          }
          created.push(result.result)
        }
        return { projectId: repo.repo.id, created }
      },
      { project, provider }
    )
    const botIds = z
      .array(z.object({ bot: z.object({ id: z.string() }) }))
      .parse(setup.created)
      .map(({ bot }) => bot.id)
    await page.evaluate(
      async ({ projectId, botIds }) => {
        const result = await window.api.runtime.call({
          method: 'bots.groups.create',
          params: {
            projectId,
            conversationKind: 'task',
            name: 'Delivery team',
            botIds,
            replyMode: { kind: 'bot', botId: botIds[0] }
          }
        })
        if (!result.ok) {
          throw new Error(result.error.message)
        }
        const state = window.__store!.getState()
        await state.fetchRepos({ runtimeEnvironmentId: null })
        state.setActiveView('messages')
      },
      { projectId: setup.projectId, botIds }
    )
    await selectChatProject(page, project)
    const room = page.locator('[data-bot-group]:visible')
    const composer = room.locator('[contenteditable=true]').last()
    await composer.fill('Plan the concurrent review.')
    await composer.press('Enter')
    await room.getByRole('button', { name: /^Progress/ }).click()
    const inspector = page.getByRole('complementary', { name: 'Work progress' })
    const builder = inspector
      .getByRole('heading', { name: 'Hold the concurrent review.', exact: true })
      .locator('..')
    await expect(builder.getByText('Running', { exact: true })).toBeVisible()
    await inspector.getByRole('button', { name: 'Close' }).click()
    await composer.fill('@Planner Is the concurrent review running?')
    await composer.press('Enter')
    await expect(room.getByText('Builder is still running.', { exact: true }).last()).toBeVisible({
      timeout: 30000
    })
    await room.getByRole('combobox', { name: 'Message mode' }).click()
    await page.getByRole('option', { name: 'Assign task' }).click()
    await composer.fill('@Planner Queue the next write.')
    await composer.press('Enter')
    await expect(room.getByText('Queued for workspace', { exact: true })).toBeVisible()
    await writeFile(path.join(scratch, 'release-review'), '')
    await expect(room.getByText('Build released.', { exact: true }).last()).toBeVisible({
      timeout: 30000
    })
  } finally {
    await writeFile(path.join(scratch, 'release-review'), '')
  }
})
