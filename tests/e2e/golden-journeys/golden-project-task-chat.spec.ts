import { selectChatProject } from './project-chat-project-journey'
import { createDesktopMobilePairingOffer } from '../remote/paired-runtime/client-hosts/paired-electron-client'
import { verifyProjectWorkbench } from './project-chat-workbench-journey'
import { pairMobileClient } from '../remote/mobile-mirror/paired-mobile-client'
import type { ProjectChatHistoryPage } from '../../../src/shared/bots/project-chat-history'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { BotGroupSchema } from '../../../src/shared/bots/bot-group-record-schema'
import { BotSchema } from '../../../src/shared/bot-types'
import type { Page } from '@stablyai/playwright-test'
import { configureGoldenStubAgent, getGoldenStubAgentLaunchEnv } from './golden-stub-agent'
import { expect } from '@stablyai/playwright-test'
import { test } from '../desktop/electron-fixtures/orca-app'
import { waitForSessionReady } from '../desktop/renderer-probes/store'

test.use({ launchEnv: getGoldenStubAgentLaunchEnv() })

test('@golden creates, configures and recovers a project task chat', async ({
  orcaPage: page,
  testRepoPath
}) => {
  await waitForSessionReady(page)
  await page.evaluate(async (path) => {
    const store = window.__store
    if (!store) {
      throw new Error('Missing desktop store')
    }
    await store.getState().updateSettings({ uiLanguage: 'en' })
    const repo = await window.api.repos.add({ path, kind: 'git' })
    if ('error' in repo) {
      throw new Error(repo.error)
    }
    await store.getState().fetchRepos({ runtimeEnvironmentId: null })
    for (const name of ['Architect', 'Builder']) {
      const bot = await window.api.runtime.call({
        method: 'bots.create',
        params: { name, agent: 'codex', takingOver: true }
      })
      if (!bot.ok) {
        throw new Error(bot.error.message)
      }
    }
  }, testRepoPath)
  await selectChatProject(page, testRepoPath)
  const chats = page.getByRole('region', { name: 'Project chats' })
  await chats.getByRole('button', { name: 'New group chat', exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Group name').fill('Export orders for finance')
  await dialog.getByRole('checkbox', { name: 'Architect' }).click()
  await dialog.getByRole('checkbox', { name: 'Builder' }).click()
  await dialog.getByRole('combobox', { name: 'Lead contact' }).click()
  await page.getByRole('option', { name: 'Only when mentioned' }).click()
  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  const room = page.locator('[data-bot-group]:visible')
  await expect(room).toHaveCount(1)
  const composer = room.locator('[contenteditable=true]:visible').last()
  await composer.click()
  await page.keyboard.insertText('Use the approved CSV columns.')
  await composer.press('Enter')
  await expect(
    room.getByText('Use the approved CSV columns.', { exact: true }).last()
  ).toBeVisible()

  await test.step('Resume from a paired phone and revoke its room access', async () => {
    const groupId = await room.getAttribute('data-bot-group')
    const offer = await createDesktopMobilePairingOffer(page)
    const phone = pairMobileClient(offer)
    try {
      const desktopUrl = page.url()
      await page.goto('about:blank')
      expect(await page.evaluate(() => Boolean(window.__store))).toBe(false)
      const { group } = await phone.call<{ group: { revision: number } }>('bots.groups.read', {
        groupId
      })
      const post = {
        groupId,
        revision: group.revision,
        messageId: randomUUID(),
        text: 'Phone confirms the CSV format.'
      }
      await phone.call('bots.groups.send', post)
      await phone.call('bots.groups.send', post)
      const matches = await phone.call<ProjectChatHistoryPage>('bots.groups.history', {
        groupId,
        query: post.text
      })
      expect(matches.entries.map((entry) => entry.id)).toEqual([post.messageId])
      await phone.call('bots.groups.stop', { groupId })
      const stopped = await phone.call<{
        group: { members: { stoppedThroughSequence?: number }[] }
      }>('bots.groups.read', { groupId })
      expect(
        stopped.group.members.every((member) => (member.stoppedThroughSequence ?? 0) > 0)
      ).toBe(true)
      await page.goto(desktopUrl)
      await waitForSessionReady(page)
      await chats.getByText('Export orders for finance', { exact: true }).first().click()
      await expect(room.getByText(post.text, { exact: true }).last()).toBeVisible()
      const recovered = await callFixtureRpc(page, 'bots.groups.history', {
        groupId,
        query: post.text
      })
      expect(recovered).toMatchObject({ entries: [{ id: post.messageId, text: post.text }] })
      const ime = await page.context().newCDPSession(page)
      try {
        await composer.click()
        await ime.send('Input.imeSetComposition', {
          text: '待确认',
          selectionStart: 3,
          selectionEnd: 3
        })
        const { group: latest } = await phone.call<{ group: { revision: number } }>(
          'bots.groups.read',
          { groupId }
        )
        await phone.call('bots.groups.send', {
          ...post,
          revision: latest.revision,
          messageId: randomUUID(),
          text: 'Phone updates progress during composition.'
        })
        await expect(
          room.getByText('Phone updates progress during composition.', { exact: true }).last()
        ).toBeVisible()
        await ime.send('Input.dispatchKeyEvent', {
          type: 'rawKeyDown',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 229
        })
        await ime.send('Input.dispatchKeyEvent', {
          type: 'keyUp',
          key: 'Enter',
          code: 'Enter',
          windowsVirtualKeyCode: 229
        })
        await ime.send('Input.insertText', { text: '待确认稿' })
        await expect(composer).toHaveText('待确认稿')
        expect(
          (
            await phone.call<ProjectChatHistoryPage>('bots.groups.history', {
              groupId,
              query: '待确认'
            })
          ).entries
        ).toEqual([])
      } finally {
        await ime.detach()
      }
      const revoked = await page.evaluate(async () => {
        const { devices } = await window.api.mobile.listDevices()
        if (devices.length !== 1) {
          throw new Error('Expected one paired phone in the isolated profile')
        }
        return window.api.mobile.revokeDevice({ deviceId: devices[0]!.deviceId })
      })
      expect(revoked.revoked).toBe(true)
      await expect(phone.call('bots.groups.history', { groupId })).rejects.toThrow()
    } finally {
      phone.dispose()
    }
  })

  await room.getByRole('button', { name: 'Group settings…' }).click()
  await dialog.getByRole('button', { name: 'Configure Architect in this chat' }).click()
  await dialog.getByLabel('Architect’s role in this chat').fill('Design the export contract.')
  await dialog.getByRole('combobox', { name: 'Lead contact' }).click()
  await page.getByRole('option', { name: 'Architect', exact: true }).click()
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await room.getByRole('button', { name: 'Group settings…' }).click()
  await dialog.getByRole('button', { name: 'Configure Architect in this chat' }).click()
  await expect(dialog.getByLabel('Architect’s role in this chat')).toHaveValue(
    'Design the export contract.'
  )
  await expect(dialog.getByRole('combobox', { name: 'Lead contact' })).toContainText('Architect')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await room.getByRole('button', { name: 'Chat history' }).click()
  const library = room.locator('[data-room-library]')
  await library.getByRole('searchbox', { name: 'Search messages' }).fill('CSV')
  const result = library
    .getByRole('article')
    .filter({ hasText: 'Use the approved CSV columns.' })
    .first()
  await result.getByRole('button').first().click()
  await library
    .getByRole('button', { name: 'View source message' })
    .filter({ visible: true })
    .first()
    .click()
  await expect(
    dialog.getByRole('article').filter({ hasText: 'Use the approved CSV columns.' })
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await room
    .getByRole('navigation', { name: 'Conversation views' })
    .getByRole('button', { name: 'Messages', exact: true })
    .click()

  await room.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Archive chat' }).click()
  await expect(room.getByText('Archived chat', { exact: true })).toBeVisible()
  await chats.getByRole('button', { name: 'Archived chats', exact: true }).click()
  await chats.getByRole('button', { name: 'Restore Export orders for finance' }).click()
  await expect(composer).toBeVisible()
})

async function callFixtureRpc(page: Page, method: string, params: Record<string, unknown>) {
  return page.evaluate(
    async (request) => {
      const answer = await window.api.runtime.call(request)
      if (!answer.ok) {
        throw new Error(answer.error.message)
      }
      return answer.result
    },
    { method, params }
  )
}

function responseField(answer: unknown, field: 'bot' | 'group'): unknown {
  if (answer && typeof answer === 'object') {
    if (field === 'bot' && 'bot' in answer) {
      return answer.bot
    }
    if (field === 'group' && 'group' in answer) {
      return answer.group
    }
  }
  throw new Error(`Missing ${field} from host`)
}

test('@golden applies a task folder change to its source and archives the chat', async ({
  orcaPage: page,
  registerPostElectronShutdownCleanup,
  electronApp
}) => {
  await electronApp.evaluate(({ shell }) => {
    shell.openExternal = async () => {
      throw new Error('Expected an in-app preview.')
    }
    shell.openPath = async () => 'Expected the in-app editor.'
  })
  const source = mkdtempSync(path.join(os.tmpdir(), 'orca-task-folder-'))
  registerPostElectronShutdownCleanup(async () => rmSync(source, { recursive: true, force: true }))
  writeFileSync(path.join(source, 'order-format.txt'), 'original')
  await waitForSessionReady(page)
  await configureGoldenStubAgent(page)
  const projectId = await page.evaluate(async (sourcePath) => {
    const store = window.__store
    if (!store) {
      throw new Error('Missing desktop store')
    }
    await store.getState().updateSettings({ uiLanguage: 'en' })
    const repo = await window.api.repos.add({ path: sourcePath, kind: 'folder' })
    if ('error' in repo) {
      throw new Error(repo.error)
    }
    await store.getState().fetchRepos({ runtimeEnvironmentId: null })
    return repo.repo.id
  }, source)
  const worker = BotSchema.parse(
    responseField(
      await callFixtureRpc(page, 'bots.create', {
        name: 'Folder worker',
        agent: 'codex',
        takingOver: true
      }),
      'bot'
    )
  )
  const group = BotGroupSchema.parse(
    responseField(
      await callFixtureRpc(page, 'bots.groups.create', {
        name: 'Folder export',
        botIds: [worker.id],
        projectId,
        projectHostId: 'local',
        conversationKind: 'task'
      }),
      'group'
    )
  )
  const readWorkspace = async () =>
    BotGroupSchema.parse(
      responseField(await callFixtureRpc(page, 'bots.groups.read', { groupId: group.id }), 'group')
    ).taskWorkspace
  await selectChatProject(page, source)
  const chats = page.getByRole('region', { name: 'Project chats' })
  await chats.getByText('Folder export', { exact: true }).click()
  const room = page.locator('[data-bot-group]:visible')
  const composer = room.locator('[contenteditable=true]:visible').last()
  await composer.click()
  await page.keyboard.insertText('Prepare a working copy.')
  await composer.press('Enter')
  await expect.poll(async () => (await readWorkspace())?.kind, { timeout: 30000 }).toBe('folder')
  const bound = await readWorkspace()
  if (!bound || bound.kind !== 'folder' || bound.path === source) {
    throw new Error('Fixture requires a private folder copy')
  }
  const edited = `export ${randomUUID()}`
  writeFileSync(path.join(bound.path, 'order-format.txt'), edited)
  expect(readFileSync(path.join(source, 'order-format.txt'), 'utf8')).toBe('original')
  await room.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Folder changes' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('order-format.txt', { exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Apply to project' }).click()
  await expect(dialog.getByText('No changed files', { exact: true })).toBeVisible()
  expect(readFileSync(path.join(source, 'order-format.txt'), 'utf8')).toBe(edited)
  await page.keyboard.press('Escape')
  await verifyProjectWorkbench(page, bound.workspaceId, edited)
  await room.getByRole('button', { name: 'More options' }).click()
  await page.getByRole('menuitem', { name: 'Archive chat' }).click()
  await expect(room.getByText('Archived chat', { exact: true })).toBeVisible()
})
