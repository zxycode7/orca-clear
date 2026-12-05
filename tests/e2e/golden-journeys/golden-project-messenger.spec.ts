import { getEffectiveKeybindingsForAction } from '../../../src/shared/keybindings/effective'
import { z } from 'zod'
import path from 'node:path'
import { mkdir, mkdtemp } from 'node:fs/promises'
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
  await page.getByRole('button', { name: 'Workbench', exact: true }).click()
  await expect
    .poll(() => page.evaluate(() => window.__store?.getState().activeWorktreeId))
    .toContain(ids[1])
  await selectChatProject(page, first)
  await expect(editor).toHaveText('Keep this draft in the north project.')
})
