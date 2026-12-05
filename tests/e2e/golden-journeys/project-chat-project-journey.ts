import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'

import { formatRuntimePathForDisplay } from '../../../src/shared/file-access/cross-platform-path'
import { goldenWorktreePathsMatch } from './golden-source-control'

export async function displayedChatProjectPath(page: Page, directory: string): Promise<string> {
  const paths = await page.evaluate(async () =>
    (await window.api.repos.list()).map((repo) => repo.path)
  )
  const registered = paths.find((candidate) => goldenWorktreePathsMatch(candidate, directory))
  if (!registered) {
    throw new Error(`No registered project for ${directory}`)
  }
  return formatRuntimePathForDisplay(registered)
}

export async function selectChatProject(page: Page, projectPath: string): Promise<void> {
  const messenger = page.locator('[data-messenger]')
  const openMessages = page.getByRole('button', { name: 'Messages', exact: true }).first()
  await messenger.or(openMessages).filter({ visible: true }).first().waitFor()
  if (!(await messenger.isVisible())) {
    await openMessages.click()
  }
  await messenger.waitFor()
  const displayPath = await displayedChatProjectPath(page, projectPath)
  const entry = page.locator('[data-project-entry]')
  if (await entry.isVisible()) {
    await entry.getByRole('button').filter({ hasText: displayPath }).click()
  } else {
    const picker = page.getByRole('combobox', { name: 'Select chat project' })
    if (!(await picker.getAttribute('title'))?.includes(displayPath)) {
      await picker.click()
      await page.getByRole('option').filter({ hasText: displayPath }).click()
    }
  }
  await expect
    .poll(() => page.getByRole('combobox', { name: 'Select chat project' }).getAttribute('title'))
    .toContain(displayPath)
}
