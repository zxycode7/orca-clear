// Build with VITE_EXPOSE_STORE=true, then run with node --import tsx (see README).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { profilePost } from './profile-post.mjs'
import {
  confirmCompositionDuringBurst,
  readDuringProgress,
  observeTailFollow
} from './reading-and-composition.mjs'
import { createRestartSession } from '../../../e2e/desktop/electron-fixtures/orca-restart.ts'

const { values } = parseArgs({
  options: {
    mode: { type: 'string', default: 'legacy' },
    size: { type: 'string' },
    out: { type: 'string' },
    'foreground-frames': { type: 'boolean', default: false },
    'source-revision': { type: 'string' }
  }
})
if (!values.out || !['legacy', 'project'].includes(values.mode)) {
  throw new Error(
    'Usage: node --import tsx tests/tools/benchmarks/project-chat/measure.mjs --mode=legacy|project --out=report.json [--size=3|4|5]'
  )
}
const sizes = values.size ? [Number(values.size)] : [3, 4, 5]
if (sizes.some((n) => ![3, 4, 5].includes(n))) {
  throw new Error('Use 3, 4 or 5.')
}
const worker = fileURLToPath(new URL('terminal-output.cjs', import.meta.url))
process.env.ORCA_BACKGROUND_LAUNCH = '1'
const report = {
  revision:
    values['source-revision'] ??
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  harnessSha256: createHash('sha256')
    .update(readFileSync(import.meta.filename))
    .update(readFileSync(worker))
    .update(readFileSync(new URL('./reading-and-composition.mjs', import.meta.url)))
    .update(readFileSync(new URL('./profile-post.mjs', import.meta.url)))
    .digest('hex'),
  mode: values.mode,
  os: process.platform,
  release: os.release(),
  cpu: os.cpus()[0]?.model,
  memoryBytes: os.totalmem(),
  viewport: { width: 1280, height: 900 },
  foregroundFrameSwitches: values['foreground-frames'],
  workload: {
    basePosts: 24,
    samplesPerPhase: 40,
    charactersPerSample: 1,
    intervalMs: 100,
    linesPerTerminal: 40,
    payloadAsciiBytesPerLine: 984,
    parallelModels: 0,
    visibleTerminalPanels: 0
  },
  measurement:
    'Hidden Electron. Input dispatch to the next two renderer animation frames is a software proxy. Display presentation, physical IME, and model tokens are unmeasured.',
  runs: []
}
const output = path.resolve(values.out)
mkdirSync(path.dirname(output), { recursive: true })
const save = () => writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`)
const percentile95 = (xs) =>
  xs.length ? [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1] : null

async function rpc(page, method, params) {
  return page.evaluate(
    async ({ method, params }) => {
      const timing =
        method === 'bots.groups.send' && params.text === window.__projectChatTiming?.text
          ? window.__projectChatTiming
          : null
      if (timing) {
        timing.sendAt = performance.now() - timing.start
      }
      const r = await window.api.runtime.call({ method, params })
      if (timing) {
        timing.ackAt = performance.now() - timing.start
      }
      if (!r.ok) {
        throw new Error(`${method}: ${r.error?.message}`)
      }
      return r.result
    },
    { method, params }
  )
}
async function waitFiles(dir, prefix, count) {
  const start = Date.now()
  while (Date.now() - start < 45000) {
    if (
      Array.from({ length: count }, (_, i) => existsSync(path.join(dir, prefix + i))).every(Boolean)
    ) {
      return
    }
    await delay(100)
  }
  throw new Error(`Terminal barrier timed out: ${prefix}`)
}
async function createRoom(page, name, botIds, projectId) {
  let { group } = await rpc(page, 'bots.groups.create', {
    name,
    botIds,
    ...(projectId ? { projectId, projectHostId: 'local', conversationKind: 'task' } : {})
  })
  if (projectId && group.projectId !== projectId) {
    throw new Error('Host did not create a project chat')
  }
  ;({ group } = await rpc(page, 'bots.groups.update', {
    groupId: group.id,
    revision: group.revision,
    replyMode: { kind: 'mentions' }
  }))
  return group
}
async function send(page, group, text) {
  return rpc(page, 'bots.groups.send', {
    groupId: group.id,
    revision: group.revision,
    messageId: randomUUID(),
    text
  })
}
async function openRoom(page, name) {
  await page.getByText(name, { exact: true }).first().click({ timeout: 20000 })
  return page.locator('[data-native-chat-root] [contenteditable=true]:visible').last()
}
// Record the DOM mutation itself. Playwright visibility waits can sample the next 1 Hz frame on a hidden runner.
async function observeRoom(page, groupId, text) {
  await page.evaluate(
    ({ groupId, text }) => {
      const root = document.body
      const started = performance.now()
      const observer = new MutationObserver(check)
      const timing = text
        ? { text, start: started, sendAt: null, ackAt: null, notifiedAt: null, postedAt: null }
        : null
      window.__projectChatTiming = timing
      const stopPost =
        timing &&
        window.api.botChanges?.onProjectPost?.((post) => {
          if (post.message.groupId === groupId && post.message.text === text) {
            timing.postedAt = performance.now() - started
          }
        })
      function notice(event) {
        const scope = event.detail?.scope
        if (
          timing &&
          (!scope?.kinds || scope.kinds.includes('groups')) &&
          (!scope?.groupIds || scope.groupIds.includes(groupId))
        ) {
          timing.notifiedAt ??= performance.now() - started
        }
      }
      if (timing) {
        window.addEventListener('orca:bots-changed', notice)
      }
      let clickedAt
      function capture() {
        clickedAt ??= performance.now()
      }
      function check() {
        const room = root.querySelector(`[data-bot-group="${CSS.escape(groupId)}"]`)
        if (!room?.checkVisibility({ visibilityProperty: true })) {
          return
        }
        if (text) {
          const walk = document.createTreeWalker(room, NodeFilter.SHOW_TEXT)
          let found = false
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            if (
              node.nodeValue === text &&
              node.parentElement?.checkVisibility({ visibilityProperty: true })
            ) {
              found = true
              break
            }
          }
          if (!found) {
            return
          }
        } else if (clickedAt === undefined) {
          return
        }
        window.__projectChatDomMs = performance.now() - (text ? started : clickedAt)
        observer.disconnect()
        stopPost?.()
        window.removeEventListener('orca:bots-changed', notice)
        root.removeEventListener('click', capture, true)
      }
      window.__projectChatDomMs = null
      if (!text) {
        root.addEventListener('click', capture, { capture: true, once: true })
      }
      observer.observe(root, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden', 'data-bot-group']
      })
    },
    { groupId, text }
  )
}
async function observedRoomMs(page) {
  const value = await page.evaluate(() => window.__projectChatDomMs)
  if (typeof value !== 'number') {
    throw new Error('The room became visible without a recorded DOM update.')
  }
  return value
}
async function launchWorkload(size) {
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'orca-chat-replay-'))
  const session = createRestartSession(
    { project: { metadata: {} } },
    { ORCA_BACKGROUND_LAUNCH: '1', VITE_EXPOSE_STORE: 'true' }
  )
  const handles = []
  let app, page
  try {
    const extraArgs = values['foreground-frames']
      ? [
          '--disable-backgrounding-occluded-windows',
          '--disable-renderer-backgrounding',
          '--disable-background-timer-throttling'
        ]
      : []
    ;({ app, page } = await session.launch({ extraArgs }))
    // The user's foreground workload needs normal frame scheduling even on an isolated hidden desktop.
    const windows = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => {
        w.webContents.setBackgroundThrottling(false)
        return {
          visible: w.isVisible(),
          focused: w.isFocused(),
          backgroundThrottling: w.webContents.getBackgroundThrottling()
        }
      })
    )
    if (windows.some((w) => w.visible || w.focused)) {
      throw new Error('Benchmark window must remain hidden')
    }
    await page.setViewportSize(report.viewport)
    await page.waitForFunction(() => window.__store?.getState()?.hydrationSucceeded === true)
    const repoDir = path.join(scratch, 'project')
    mkdirSync(repoDir)
    const registered = await page.evaluate(async (projectPath) => {
      const added = await window.api.repos.add({ path: projectPath, kind: 'folder' })
      if ('error' in added) {
        throw new Error(added.error)
      }
      await window.__store.getState().fetchRepos({ runtimeEnvironmentId: null })
      return { id: added.repo.id, path: added.repo.path }
    }, repoDir)
    const projectId = registered.id
    if (values.mode === 'project') {
      const shownPath = path.normalize(registered.path)
      if (!(await page.locator('[data-messenger]').isVisible())) {
        await page.getByRole('button', { name: 'Messages', exact: true }).first().click()
      }
      const entry = page.locator('[data-project-entry]')
      if (await entry.isVisible()) {
        await entry.getByRole('button').filter({ hasText: shownPath }).click()
      } else {
        await page.getByRole('combobox', { name: 'Select chat project' }).click()
        await page.getByRole('option').filter({ hasText: shownPath }).click()
      }
    }
    const bots = []
    for (let i = 0; i < size; i++) {
      bots.push(
        (
          await rpc(page, 'bots.create', {
            name: `Replay member ${i + 1}`,
            agent: 'codex',
            takingOver: true
          })
        ).bot
      )
    }
    const ids = bots.map((b) => b.id)
    const project = values.mode === 'project' ? projectId : undefined
    const room = await createRoom(page, 'Order export replay', ids, project)
    const other = await createRoom(page, 'Audit replay', ids, project)
    for (let i = 0; i < report.workload.basePosts; i++) {
      await send(page, room, `Progress ${i} · 已记录工作进展`)
    }
    for (let i = 0; i < size * size; i++) {
      const bot = bots[Math.floor(i / size)]
      const { terminal } = await rpc(page, 'terminal.create', {
        worktree: `id:folder:${bot.folderWorkspaceId}`,
        title: `Replay ${i + 1}`,
        focus: false,
        presentation: 'background',
        command: 'node -e "require(process.env.ORCA_BENCH_REPLAY_SCRIPT)"',
        env: {
          ORCA_BENCH_REPLAY_SCRIPT: worker,
          ORCA_BENCH_REPLAY_DIR: scratch,
          ORCA_BENCH_REPLAY_SLOT: String(i)
        }
      })
      handles.push(terminal.handle)
    }
    await waitFiles(scratch, 'ready-', handles.length)
    const composer = await openRoom(page, room.name)
    await composer.waitFor()
    await page.evaluate(() => {
      const original = window.__store.getState().fetchFolderWorkspaces
      window.__projectChatDirectoryReads = 0
      window.__store.setState({
        fetchFolderWorkspaces: (...args) => {
          window.__projectChatDirectoryReads++
          return original(...args)
        }
      })
    })
    const cdp = await page.context().newCDPSession(page)
    const samples = []
    for (const phase of ['idle', 'burst']) {
      await composer.click()
      const composition =
        phase === 'burst'
          ? await confirmCompositionDuringBurst({
              page,
              cdp,
              composer,
              readRoom: () => rpc(page, 'bots.groups.read', { groupId: room.id }),
              beginBurst: async () => {
                writeFileSync(path.join(scratch, 'burst'), '')
                await waitFiles(scratch, 'began-', handles.length)
              }
            })
          : null
      await page.evaluate(() => {
        const probe = {
          samples: [],
          frames: [],
          longFrames: [],
          raf: 0,
          lastFrame: 0,
          observer: null,
          listen: null
        }
        probe.listen = (e) => {
          if (!e.target.closest('[contenteditable=true]')) {
            return
          }
          const start = performance.now()
          requestAnimationFrame(() =>
            requestAnimationFrame(() => probe.samples.push(performance.now() - start))
          )
        }
        document.addEventListener('input', probe.listen, true)
        const frame = (now) => {
          if (probe.lastFrame) {
            probe.frames.push(now - probe.lastFrame)
          }
          probe.lastFrame = now
          probe.raf = requestAnimationFrame(frame)
        }
        probe.raf = requestAnimationFrame(frame)
        if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
          probe.observer = new PerformanceObserver((list) =>
            probe.longFrames.push(...list.getEntries().map((e) => e.duration))
          )
          probe.observer.observe({ type: 'long-animation-frame' })
        }
        window.__projectChatPerf = probe
      })
      const progress = []
      const progressDom = []
      const progressStages = []
      for (let i = 0; i < report.workload.samplesPerPhase; i++) {
        await cdp.send('Input.insertText', { text: '字' })
        if (i % 10 === 0) {
          const text = `回执 ${phase} ${i}`
          await observeRoom(page, room.id, text)
          const start = performance.now()
          await send(page, room, text)
          await page
            .locator('[data-native-chat-root]')
            .getByText(text, { exact: true })
            .last()
            .waitFor()
          progress.push(performance.now() - start)
          progressDom.push(await observedRoomMs(page))
          progressStages.push(
            await page.evaluate(() => {
              const { sendAt, ackAt, notifiedAt, postedAt } = window.__projectChatTiming
              return { sendAt, ackAt, notifiedAt, postedAt: postedAt ?? null }
            })
          )
          await page
            .locator('[data-native-chat-root]')
            .getByText(text, { exact: true })
            .last()
            .scrollIntoViewIfNeeded()
        }
        await delay(report.workload.intervalMs)
      }
      if (phase === 'burst') {
        await waitFiles(scratch, 'done-', handles.length)
      }
      // Hidden Windows renderers can take several seconds to present both animation frames.
      await page.waitForFunction(
        (count) => window.__projectChatPerf.samples.length >= count,
        report.workload.samplesPerPhase,
        { polling: 100, timeout: 20_000 }
      )
      const data = await page.evaluate(async () => {
        const p = window.__projectChatPerf
        document.removeEventListener('input', p.listen, true)
        cancelAnimationFrame(p.raf)
        p.observer?.disconnect()
        delete window.__projectChatPerf
        const snap = await window.api.memory.getSnapshot()
        return {
          inputToTwoRafMs: p.samples,
          frameIntervalsMs: p.frames,
          longAnimationFramesMs: p.observer ? p.longFrames : null,
          electronAppBytes: snap?.app?.memory ?? null,
          managedTotalBytes: snap?.totalMemory ?? null,
          processMemoryMetric: snap?.processMemoryMetric ?? null,
          memorySampleAgeMs: snap?.collectedAt ? Date.now() - snap.collectedAt : null
        }
      })
      const tailFollow = await observeTailFollow(
        page,
        room.id,
        (text) => send(page, room, text),
        `跟随最新消息 ${phase}`
      )
      const reading = await readDuringProgress({
        page,
        cdp,
        groupId: room.id,
        send: (text) => send(page, room, text),
        text: `阅读中收到进展 ${phase}`
      })
      const switches = []
      for (let i = 0; i < 5; i++) {
        const before = await page.evaluate(() => window.__projectChatDirectoryReads)
        await observeRoom(page, other.id)
        const start = performance.now()
        await (await openRoom(page, other.name)).waitFor()
        await page.locator(`[data-bot-group="${other.id}"]`).waitFor()
        const elapsedMs = performance.now() - start
        const after = await page.evaluate(() => window.__projectChatDirectoryReads)
        switches.push({
          elapsedMs,
          clickToDomMs: await observedRoomMs(page),
          folderCatalogReads: after - before
        })
        await (await openRoom(page, room.name)).waitFor()
        await page.locator(`[data-bot-group="${room.id}"]`).waitFor()
      }
      samples.push({
        phase,
        reading,
        tailFollow,
        composition,
        heldPtys: handles.length,
        rendererThrottling: await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows().map((w) => w.webContents.getBackgroundThrottling())
        ),
        inputToTwoRafP95Ms: percentile95(data.inputToTwoRafMs),
        progressToDomMs: progress,
        observedProgressToDomMs: progressDom,
        progressStages,
        switches,
        switchToRoomDomP95Ms: percentile95(switches.map((sample) => sample.elapsedMs)),
        ...data
      })
      console.log(
        'Replay',
        size,
        phase,
        'samples',
        data.inputToTwoRafMs.length,
        'P95',
        percentile95(data.inputToTwoRafMs)
      )
    }
    let postProfile = null
    if (size === 3) {
      await composer.click()
      for (let i = 0; i < 10; i++) {
        await cdp.send('Input.insertText', { text: '字' })
        if (i < 9) {
          await delay(report.workload.intervalMs)
        }
      }
      postProfile = await profilePost(page, cdp, room.id, (text) => send(page, room, text))
    }
    const recoveredOutputs = await Promise.all(
      handles.map(async (terminal, i) => {
        const { terminal: view } = await rpc(page, 'terminal.read', { terminal, limit: 80 })
        return view.tail.some((line) => line.includes(`TASK_CHAT_BURST_DONE_${i}`))
      })
    )
    if (!recoveredOutputs.every(Boolean)) {
      throw new Error('A terminal lost its burst completion marker')
    }
    if (samples.some((phase) => phase.inputToTwoRafMs.length !== report.workload.samplesPerPhase)) {
      throw new Error('Incomplete input samples')
    }
    const finalWindows = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), focused: w.isFocused() }))
    )
    if (finalWindows.some((w) => w.visible || w.focused)) {
      throw new Error('Window visibility changed during the replay')
    }
    report.runs.push({
      postProfile,
      appliedFrameSwitches: await app.evaluate(
        ({ app }, flags) => flags.filter((flag) => app.commandLine.hasSwitch(flag.slice(2))),
        extraArgs
      ),
      members: size,
      terminalsPerMember: size,
      recoveredOutputs,
      windows,
      finalWindows,
      samples
    })
    save()
  } finally {
    if (page) {
      await Promise.allSettled(handles.map((terminal) => rpc(page, 'terminal.close', { terminal })))
    }
    try {
      await session.dispose(app)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
}
for (const size of sizes) {
  await launchWorkload(size)
}
