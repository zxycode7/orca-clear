import { readFile } from 'node:fs/promises'
import path from 'node:path'

// Profile one synthetic post outside the acceptance samples. Report call sites, never page text or RPC payloads.
export async function profilePost(page, cdp, groupId, send) {
  const text = '回执 · 独立诊断'
  await cdp.send('Profiler.enable')
  await cdp.send('Profiler.start')
  await page.evaluate(
    ({ groupId, text }) => {
      const room = document.querySelector(`[data-bot-group="${CSS.escape(groupId)}"]`)
      const start = performance.now()
      const times = {}
      const mark = (key) => {
        times[key] ??= performance.now() - start
      }
      const inspect = () => {
        if (!room.textContent.includes(text)) {
          return
        }
        mark('textInDom')
        const element = [...room.querySelectorAll('[data-native-chat-message-id]')].find((node) =>
          node.textContent.includes(text)
        )
        if (element?.checkVisibility({ visibilityProperty: true })) {
          mark('visible')
        }
      }
      const mutations = new MutationObserver(inspect)
      mutations.observe(room, { childList: true, subtree: true, characterData: true })
      const channels = []
      const turn = () => {
        if (times.event !== undefined) {
          return
        }
        mark('event')
        queueMicrotask(() => mark('microtask'))
        const channel = new MessageChannel()
        channels.push(channel)
        channel.port1.onmessage = () => mark('messageChannel')
        channel.port2.postMessage(null)
        setTimeout(() => mark('timer'), 0)
        requestAnimationFrame(() => mark('frame'))
      }
      const clean = window.api.botChanges.onProjectPost?.((post) => {
        if (post.message.text === text && post.message.groupId === groupId) {
          turn()
        }
      })
      const onChange = (event) => {
        const scope = event.detail?.scope
        const rooms = scope?.receivedGroupIds ?? scope?.groupIds
        if (
          (!scope?.kinds || scope.kinds.includes('groups')) &&
          (!rooms || rooms.includes(groupId))
        ) {
          turn()
        }
      }
      window.addEventListener('orca:bots-changed', onChange)
      window.__finishRoomProbe = () => {
        inspect()
        mutations.disconnect()
        clean?.()
        window.removeEventListener('orca:bots-changed', onChange)
        for (const channel of channels) {
          channel.port1.close()
          channel.port2.close()
        }
        delete window.__finishRoomProbe
        return times
      }
    },
    { groupId, text }
  )
  await send(text)
  await page
    .locator(`[data-bot-group="${groupId}"]`)
    .getByText(text, { exact: true })
    .last()
    .waitFor()
  const times = await page.evaluate(() => window.__finishRoomProbe())
  const { profile } = await cdp.send('Profiler.stop')
  await cdp.send('Profiler.disable')
  const nodes = new Map(profile.nodes.map((node) => [node.id, node.callFrame]))
  const costs = new Map()
  const scrollSites = new Map()
  for (const [index, id] of (profile.samples ?? []).entries()) {
    const frame = nodes.get(id)
    if (!frame) {
      continue
    }
    const file = frame.url.split('/').at(-1)?.split('?')[0] ?? ''
    const key = [
      frame.functionName || '(anonymous)',
      file,
      `${frame.lineNumber + 1}:${frame.columnNumber + 1}`
    ].join(' ')
    if (/^BotGroupTranscriptOwner-[\w-]+\.js$/.test(file)) {
      scrollSites.set(key, { file, line: frame.lineNumber, column: frame.columnNumber })
    }
    costs.set(key, (costs.get(key) ?? 0) + (profile.timeDeltas[index] ?? 0) / 1000)
  }
  const sorted = [...costs].sort((a, b) => b[1] - a[1]).slice(0, 20)
  const sampledScrollSites = []
  for (const [key, selfMs] of sorted) {
    const site = scrollSites.get(key)
    if (!site) {
      continue
    }
    const code = await readFile(path.join(process.cwd(), 'out/renderer/assets', site.file), 'utf8')
    const line = code.split('\n')[site.line] ?? ''
    sampledScrollSites.push({
      key,
      selfMs,
      excerpt: line.slice(Math.max(0, site.column - 24), site.column + 144)
    })
  }
  return { times, topSelfMs: sorted, sampledScrollSites }
}
