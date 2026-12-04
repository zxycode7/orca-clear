import { expect, type Page } from '@stablyai/playwright-test'

export async function quoteProjectReview(page: Page, groupId: string, commit: string) {
  const line = page
    .locator('.view-lines .view-line:visible')
    .filter({ hasText: 'target change' })
    .last()
  await line.click()
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control'
  await page.keyboard.press(`${modifier}+Shift+A`)
  const note = page.getByPlaceholder('Add note for the AI').last()
  await note.fill('Preserve the target branch wording.')
  await note.press(`${modifier}+Enter`)
  await page.getByRole('button', { name: 'Quote line notes in chat' }).click()
  const room = page.locator('[data-bot-group]:visible')
  await expect(room).toHaveAttribute('data-bot-group', groupId)
  const composer = room.locator('[contenteditable=true]:visible').last()
  await expect(composer).toContainText('Preserve the target branch wording.')
  await expect(composer).toContainText('delivery.txt')
  await expect(composer).toContainText(/Line: [12]/)
  await expect(composer).toContainText(commit)
  await composer.press('Enter')
  await room.getByRole('link', { name: commit, exact: true }).last().click()
  await expect(
    page
      .getByRole('dialog')
      .getByRole('article')
      .filter({ hasText: `Git commit ${commit}` })
      .first()
  ).toBeVisible()
  await page.keyboard.press('Escape')
}
