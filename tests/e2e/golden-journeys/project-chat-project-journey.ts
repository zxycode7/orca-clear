import type { Page } from '@stablyai/playwright-test'
import { expect } from '@stablyai/playwright-test'

export async function selectChatProject(page: Page, projectPath: string): Promise<void> {
  const messenger = page.locator('[data-messenger]')
  if (!(await messenger.isVisible())) {
    await page.getByRole('button', { name: 'Messages', exact: true }).first().click()
  }
  const entry = page.locator('[data-project-entry]')
  if (await entry.isVisible()) {
    await entry.getByRole('button').filter({ hasText: projectPath }).click()
  } else {
    const picker = page.getByRole('combobox', { name: 'Select chat project' })
    if (!(await picker.getAttribute('title'))?.includes(projectPath)) {
      await picker.click()
      await page.getByRole('option').filter({ hasText: projectPath }).click()
    }
  }
  await expect
    .poll(() => page.getByRole('combobox', { name: 'Select chat project' }).getAttribute('title'))
    .toContain(projectPath)
}
