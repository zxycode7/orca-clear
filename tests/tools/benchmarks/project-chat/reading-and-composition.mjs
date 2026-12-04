// Keep functional probes outside the forty input-to-frame samples.
export async function confirmCompositionDuringBurst({ cdp, composer, beginBurst, readRoom }) {
  const previous = await composer.textContent()
  const before = await readRoom()
  await cdp.send('Input.imeSetComposition', { text: '审查', selectionStart: 2, selectionEnd: 2 })
  await beginBurst()
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 }
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...enter })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...enter })
  await cdp.send('Input.insertText', { text: '审查稿' })
  const draft = await composer.textContent()
  const after = await readRoom()
  const result = {
    draftPreserved: draft.replace('审查稿', '') === previous && draft.includes('审查稿'),
    noPost: before.messages.at(-1)?.id === after.messages.at(-1)?.id
  }
  await composer.fill(previous)
  return result
}

export async function readDuringProgress({ page, cdp, groupId, send, text }) {
  const scroller = page.locator(`[data-bot-group="${groupId}"] [data-native-chat-scroll]`).last()
  const probe = await scroller.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    node.scrollTop = node.scrollHeight
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      at: node.scrollTop,
      range: node.scrollHeight - node.clientHeight
    }
  })
  if (probe.range < 200) {
    throw new Error('The room has no scrollable history for the reading probe.')
  }
  await scroller.evaluate((node) => {
    window.__projectChatWheelMs = null
    node.addEventListener(
      'wheel',
      () => {
        const start = performance.now()
        node.addEventListener(
          'scroll',
          () => {
            window.__projectChatWheelMs = performance.now() - start
          },
          { once: true, passive: true }
        )
      },
      { once: true, passive: true }
    )
  })
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseWheel',
    x: probe.x,
    y: probe.y,
    deltaX: 0,
    deltaY: -360
  })
  await page.waitForFunction(() => typeof window.__projectChatWheelMs === 'number', null, {
    polling: 50,
    timeout: 10000
  })
  const at = await scroller.evaluate((node) => node.scrollTop)
  await send(text)
  await scroller.getByText(text, { exact: true }).last().waitFor({ state: 'attached' })
  const after = await scroller.evaluate((node) => node.scrollTop)
  const wheelToScrollMs = await page.evaluate(() => window.__projectChatWheelMs)
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight
  })
  return { wheelToScrollMs, scrolledPx: probe.at - at, shiftAfterPostPx: after - at }
}

export async function observeTailFollow(page, groupId, send, text) {
  const scroller = page.locator(`[data-bot-group="${groupId}"] [data-native-chat-scroll]`).last()
  const geometry = () =>
    scroller.evaluate((node) => ({
      height: node.scrollHeight,
      gap: node.scrollHeight - node.clientHeight - node.scrollTop
    }))
  const before = await geometry()
  await send(text)
  await scroller.getByText(text, { exact: true }).last().waitFor({ state: 'attached' })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  )
  const after = await geometry()
  return { beforeGapPx: before.gap, afterGapPx: after.gap, growthPx: after.height - before.height }
}
