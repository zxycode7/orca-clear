import { expect, type Page } from '@stablyai/playwright-test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import { readPaneIdentitySnapshot } from '../terminal/layout/terminal-pane-identity'
import { waitForTerminalOutput } from '../terminal/layout/terminal-pane-operations'

export async function verifyProjectChatTerminal(page: Page, groupId: string, scratch: string) {
  const chats = page.getByRole('region', { name: 'Project chats' })
  await chats.getByText('Windowless handoff', { exact: true }).first().click()
  const closeTerminal = () =>
    page
      .locator('.messenger-workspace-heading')
      .getByRole('button', { name: 'Close panel', exact: true })
      .click()
  const room = page.locator('[data-bot-group]:visible')
  const composer = room.locator('[contenteditable=true]:visible').last()
  await composer.fill('@Builder Report a blocked format check.')
  await composer.press('Enter')
  await expect(room.getByRole('button', { name: /Builder, Failed/ })).toBeVisible()
  await room
    .locator('details')
    .filter({ hasText: 'The order file is missing.' })
    .locator('summary')
    .click()
  await expect(
    room.locator('details[open] pre').filter({ hasText: 'The order file is missing.' })
  ).toBeVisible()
  await room
    .locator('details[open]')
    .filter({ hasText: 'The order file is missing.' })
    .locator('summary')
    .click()
  await composer.fill('@Builder Open a terminal for format checks.')
  await composer.press('Enter')
  await expect(
    room.getByText('Which output format should I check?', { exact: true }).last()
  ).toBeVisible()
  await room.getByText('CSV', { exact: true }).last().click()
  await room.getByRole('button', { name: 'Allow', exact: true }).last().click()
  await expect(
    room.getByText('The format-check terminal has been created.', { exact: true }).last()
  ).toBeVisible({ timeout: 45_000 })
  const { terminal, dispatchId } = z
    .object({ terminal: z.string(), dispatchId: z.string(), mode: z.literal('terminal') })
    .parse(JSON.parse(await readFile(path.join(scratch, 'worker-receipt'), 'utf8')))
  const showTerminal = async () => {
    const shown = await page.evaluate(async (terminal) => {
      const result = await window.api.runtime.call({
        method: 'terminal.show',
        params: { terminal }
      })
      if (!result.ok) {
        throw new Error(result.error.message)
      }
      return result.result
    }, terminal)
    return z
      .object({
        terminal: z.object({ handle: z.string(), ptyId: z.string(), incarnationId: z.string() })
      })
      .parse(shown).terminal
  }
  const original = await showTerminal()
  const state = () =>
    page.evaluate(
      async ({ terminal, groupId }) => {
        const call = (method: string, params: Record<string, unknown>) =>
          window.api.runtime.call({ method, params })
        const [group, view] = await Promise.all([
          call('bots.groups.read', { groupId }),
          call('terminal.read', { terminal, limit: 80 })
        ])
        if (!group.ok || !view.ok) {
          throw new Error('The group or terminal could not be read.')
        }
        return { group: group.result, view: view.result }
      },
      { terminal, groupId }
    )
  const result = z
    .object({
      group: z.object({
        messages: z.array(
          z.object({
            turns: z.array(
              z.object({ botName: z.string(), workerDispatchIds: z.array(z.string()).optional() })
            )
          })
        )
      }),
      view: z.object({ terminal: z.object({ tail: z.array(z.string()) }) })
    })
    .parse(await state())
  expect(
    result.group.messages
      .flatMap((m) => m.turns)
      .find((turn) => turn.workerDispatchIds?.includes(dispatchId))?.botName
  ).toBe('Builder')
  expect(result.view.terminal.tail.join('\n')).toContain('GOLDEN_STUB_AGENT_READY')
  await composer.fill('Keep this note while I inspect the terminal.')
  const workers = room.getByRole('button', { name: /Workers.*1/ }).last()
  await workers.click()
  const worker = room.getByRole('button', { name: /Check format/ }).first()
  await worker.click()
  await waitForTerminalOutput(page, 'GOLDEN_STUB_AGENT_READY', 20_000)
  await expect(
    page
      .locator('.messenger-workspace-heading')
      .getByRole('heading', { name: 'Windowless handoff' })
  ).toBeVisible()
  await closeTerminal()
  await expect(composer).toHaveText('Keep this note while I inspect the terminal.')
  if (!(await worker.isVisible())) {
    await workers.click()
  }
  await worker.click()
  await waitForTerminalOutput(page, 'GOLDEN_STUB_AGENT_READY', 20_000)
  expect((await readPaneIdentitySnapshot(page))?.panes.map((p) => p.ptyId)).toContain(
    original.ptyId
  )
  expect(await showTerminal()).toEqual(original)
  await closeTerminal()
  await expect(composer).toHaveText('Keep this note while I inspect the terminal.')
  const stopped = await page.evaluate(async (groupId) => {
    const response = await window.api.runtime.call({
      method: 'bots.groups.stop',
      params: { groupId }
    })
    if (!response.ok) {
      throw new Error(response.error.message)
    }
    return response.result
  }, groupId)
  const receipt = z
    .object({
      workerStops: z.array(
        z.object({
          dispatchId: z.string(),
          state: z.string().optional(),
          ok: z.boolean(),
          detail: z.string().nullish()
        })
      )
    })
    .parse(stopped)
  expect(receipt.workerStops.find((result) => result.dispatchId === dispatchId)).toMatchObject({
    state: 'stopped',
    ok: true
  })
}
