import { expect, type Page } from '@stablyai/playwright-test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import path from 'node:path'
import { z } from 'zod'

export async function verifyProjectWorkbench(page: Page, workspaceId: string, fileText: string) {
  await page.setViewportSize({ width: 1024, height: 768 })
  const panelPath = path.join(process.cwd(), 'examples/plugins/hello-components')
  const load = (approvalFingerprint?: string) =>
    page.evaluate(
      ({ path, approvalFingerprint }) =>
        window.api.runtime.call({
          method: 'plugins.devLoad',
          params: { path, approvalFingerprint }
        }),
      { path: panelPath, approvalFingerprint }
    )
  const denied = await load()
  if (denied.ok) {
    throw new Error('An unapproved plugin ran in the new profile.')
  }
  expect(denied.error.code).toBe('approval_required')
  const approval = z
    .object({
      pluginKey: z.literal('local.hello-components'),
      approvalFingerprint: z.string(),
      grants: z.object({
        execution: z.literal('sandboxed-ui'),
        capabilities: z.array(z.unknown()).length(0)
      })
    })
    .parse(denied.error.data)

  let previewCount = 0
  const server = createServer((request, response) => {
    if (request.url === '/orders') {
      previewCount++
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<title>Order preview</title><h1>Approved export format</h1>')
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing preview port.')
    }
    const url = `http://127.0.0.1:${address.port}/orders`
    await page.evaluate(() =>
      window
        .__store!.getState()
        .updateSettings({ openLinksInApp: true, openLinksInAppInBackground: false })
    )
    const room = page.locator('[data-bot-group]:visible')
    const composer = room.locator('[contenteditable=true]:visible').last()
    await composer.fill(
      `[Delivery file](./order-format.txt) · [Order preview](${url}) · [Format panel](#plugin:local.hello-components/todos)`
    )
    await composer.press('Enter')
    const reopen = () =>
      page
        .locator('.messenger-workspace-heading')
        .getByRole('button', { name: 'Close panel', exact: true })
        .click()
    await composer.fill('Keep my workbench draft.')
    await room.getByRole('link', { name: 'Format panel' }).click()
    await expect(page.getByText('This plugin panel is unavailable.', { exact: true })).toBeVisible()
    await expect(composer).toHaveText('Keep my workbench draft.')
    expect((await load(approval.approvalFingerprint)).ok).toBe(true)
    await room.getByRole('link', { name: 'Delivery file' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Open file/ })
      .click()
    await expect(
      page.locator('.messenger-workspace-heading').getByRole('heading', { name: 'Folder export' })
    ).toBeVisible()
    await expect(page.getByRole('textbox', { name: 'Editor content' })).toBeVisible()
    await expect
      .poll(
        async () => {
          const lines = await page
            .locator('.monaco-editor:visible .view-lines .view-line')
            .allTextContents()
          return lines.join('').replace(/\s/gu, '')
        },
        { timeout: 25_000 }
      )
      .toContain(fileText.replace(/\s/gu, ''))
    await reopen()
    await expect(composer).toHaveText('Keep my workbench draft.')
    await room.getByRole('link', { name: 'Order preview' }).click()
    await page
      .getByRole('dialog')
      .getByRole('button', { name: /^Orca Browser/ })
      .click()
    await expect.poll(() => previewCount, { timeout: 20_000 }).toBeGreaterThan(0)
    await reopen()
    await room.getByRole('link', { name: 'Format panel' }).click()
    await expect(page.getByText('Read the components guide', { exact: true }).last()).toBeVisible({
      timeout: 20_000
    })
    expect(await page.evaluate(() => window.__store!.getState().activeWorktreeId)).toBe(workspaceId)
    await reopen()
    await expect(composer).toHaveText('Keep my workbench draft.')
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
