// A deterministic Codex JSONL peer for the windowless handoff journey. Its private copy lives in the test profile.
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { createRequire } = require('node:module')
const { createInterface } = require('node:readline')

if (!process.argv.includes('app-server')) {
  console.log('codex-cli 0.163.0')
  process.exit(0)
}

const threads = new Map()
const commandEnv = new Map()
const pendingAnswers = new Map()
function ask(method, params) {
  const id = randomUUID()
  const answer = new Promise((resolve) => pendingAnswers.set(id, resolve))
  send({ id, method, params })
  return answer
}
const send = (frame) => process.stdout.write(`${JSON.stringify(frame)}\n`)
const notice = (method, params) => send({ method, params })
const mark = (name) => fs.appendFileSync(path.join(__dirname, 'steps'), `${name}\n`)

function waitForFixture(name) {
  return new Promise((resolve, reject) => {
    const marker = path.join(__dirname, name)
    const finish = (error) => {
      watcher.close()
      clearTimeout(timeout)
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    }
    const check = () => {
      if (fs.existsSync(marker)) {
        finish()
      }
    }
    const watcher = fs.watch(__dirname, check)
    const timeout = setTimeout(
      () => finish(new Error(`Fixture handshake timed out: ${name}`)),
      90_000
    )
    watcher.on('error', finish)
    check()
  })
}

async function handle({ id, method, params = {}, result }) {
  if (!method) {
    pendingAnswers.get(id)?.(result)
    pendingAnswers.delete(id)
    return
  }
  if (id === undefined) {
    return
  }
  const answer = (result) => send({ id, result })
  if (method === 'initialize') {
    return answer({ userAgent: 'orca-golden/0.163.0', codexHome: __dirname })
  }
  if (method === 'account/read') {
    return answer({ account: { type: 'apiKey' }, requiresOpenaiAuth: false })
  }
  if (method === 'config/read') {
    return answer({ config: { model: 'fixture' }, origins: {}, layers: [] })
  }
  if (method === 'thread/start' || method === 'thread/resume') {
    const thread = {
      id: params.threadId ?? randomUUID(),
      cwd: params.cwd,
      turns: [],
      status: { type: 'idle' }
    }
    threads.set(thread.id, thread)
    const prefix = 'shell_environment_policy.set.'
    commandEnv.set(
      thread.id,
      Object.fromEntries(
        Object.entries(params.config ?? {})
          .filter(([key]) => key.startsWith(prefix))
          .map(([key, value]) => [key.slice(prefix.length), value])
      )
    )
    notice('thread/started', { thread })
    return answer({ thread, model: 'fixture', modelProvider: 'fixture', cwd: params.cwd })
  }
  if (method === 'thread/read') {
    return answer({ thread: threads.get(params.threadId) })
  }
  if (method !== 'turn/start') {
    return answer({ data: [], nextCursor: null })
  }

  const input = params.input
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
  const turnId = randomUUID()
  const notify = (name, fields) => notice(name, { threadId: params.threadId, turnId, ...fields })
  const turn = { id: turnId, status: 'inProgress', items: [] }
  answer({ turn })
  notify('turn/started', { turn })
  const user = {
    type: 'userMessage',
    id: params.clientUserMessageId ?? randomUUID(),
    content: params.input
  }
  notify('item/started', { item: user })
  notify('item/completed', { item: user })
  const taskText = input.split(/\(message [^\n]+\):\n/u).at(-1)
  const plan = taskText === 'Plan the concurrent review.'
  const build = taskText === '@Builder Hold the concurrent review.'
  const progress = taskText?.includes('Is the concurrent review running?')
  if (build) {
    await waitForFixture('release-review')
  }
  const first = input.includes('Prepare the windowless fixture plan.')
  const delegated = input.includes('@Builder Execute the windowless fixture plan.')
  if (first) {
    mark('planner-started')
    await waitForFixture('continue')
  }
  let originalId
  if (delegated && !first) {
    const cli = fs.readFileSync(path.join(__dirname, 'cli-path'), 'utf8')
    const { runProcess } = createRequire(cli)('@orca/process-host')
    const { code, stdout } = await runProcess({
      program: process.execPath,
      args: [cli, 'bot', 'history', '--query', 'Prepare the windowless fixture plan.', '--json'],
      env: { ...process.env, ...commandEnv.get(params.threadId) },
      cwd: threads.get(params.threadId).cwd,
      timeoutMs: 15_000
    })
    if (code !== 0) {
      throw new Error('The scoped history command failed.')
    }
    originalId = JSON.parse(stdout).result.entries.find(
      (entry) => entry.authorId === 'owner' && entry.text === 'Prepare the windowless fixture plan.'
    )?.id
    if (!originalId) {
      throw new Error('The assigned member did not retrieve the original room message.')
    }
    mark('builder-read-original')
    const delivery = input.match(/Orca-Task-Delivery: ([^"\s]+)/)?.[1]
    const cwd = threads.get(params.threadId).cwd
    if (!delivery) {
      throw new Error('Missing Git delivery identity')
    }
    const git = async (...args) => {
      const result = await runProcess({ program: 'git', args, cwd, timeoutMs: 15_000 })
      if (result.code !== 0) {
        throw new Error(result.stderr || result.stdout)
      }
      return result.stdout
    }
    fs.writeFileSync(path.join(cwd, 'delivery.txt'), 'builder change\n')
    await git('commit', '-qam', 'Implement delivery')
    mark('builder-committed')
    await waitForFixture('integrate')
    const merge = await runProcess({
      program: 'git',
      args: ['merge', '--no-edit', 'main'],
      cwd,
      timeoutMs: 15_000
    })
    if (merge.code !== 1 || !(await git('ls-files', '-u', '--', 'delivery.txt')).trim()) {
      throw new Error('Expected a real conflict on the task branch')
    }
    fs.writeFileSync(path.join(cwd, 'delivery.txt'), 'target change\nbuilder change\n')
    await git('add', 'delivery.txt')
    const check = await runProcess({
      program: process.execPath,
      args: ['check.cjs'],
      cwd,
      timeoutMs: 15_000
    })
    if (check.code !== 0) {
      throw new Error(check.stderr)
    }
    await git('commit', '-qm', 'Integrate target change', '-m', `Orca-Task-Delivery: ${delivery}`)
  }
  const terminalRequested = input.includes('Open a terminal for format checks.')
  if (input.includes('Report a blocked format check.')) {
    notify('turn/completed', {
      turn: {
        ...turn,
        status: 'failed',
        items: [user],
        error: { message: 'The order file is missing.' }
      }
    })
    return
  }
  if (terminalRequested) {
    const question = await ask('item/tool/requestUserInput', {
      threadId: params.threadId,
      turnId,
      itemId: randomUUID(),
      isBlocking: true,
      questions: [
        {
          id: 'format',
          header: 'Output format',
          question: 'Which output format should I check?',
          isOther: false,
          isSecret: false,
          options: [
            { label: 'CSV', description: 'Comma-separated columns' },
            { label: 'JSON', description: 'Structured objects' }
          ]
        }
      ]
    })
    if (!question?.answers?.format?.answers?.includes('CSV')) {
      throw new Error('Missing the owner’s format selection')
    }
    const approval = await ask('item/commandExecution/requestApproval', {
      threadId: params.threadId,
      turnId,
      itemId: randomUUID(),
      command: 'node check.cjs',
      reason: 'Validate the export format.',
      availableDecisions: ['accept', 'decline', 'cancel']
    })
    if (approval?.decision !== 'accept') {
      throw new Error('Missing the owner’s check approval')
    }

    const cli = fs.readFileSync(path.join(__dirname, 'cli-path'), 'utf8')
    const { runProcess } = createRequire(cli)('@orca/process-host')
    const worker = await runProcess({
      program: process.execPath,
      args: [
        cli,
        'orchestration',
        'worker-start',
        '--spec',
        'Check the file format',
        '--task-title',
        'Check format',
        '--agent',
        'claude',
        '--worktree',
        'current',
        '--keep-open',
        '--timeout-ms',
        '8000',
        '--json'
      ],
      env: { ...process.env, ...commandEnv.get(params.threadId) },
      cwd: threads.get(params.threadId).cwd,
      timeoutMs: 25000
    })
    if (worker.code !== 0) {
      throw new Error('Could not start the format-check terminal.')
    }
    const { dispatchId, terminal, mode } = JSON.parse(worker.stdout).result
    fs.writeFileSync(
      path.join(__dirname, 'worker-receipt'),
      JSON.stringify({ dispatchId, terminal, mode })
    )
  }
  const text = plan
    ? '@Builder Hold the concurrent review.'
    : build
      ? 'Build released.'
      : progress
        ? input.includes('"botName":"Builder","state":"running"')
          ? 'Builder is still running.'
          : 'No active builder in context.'
        : terminalRequested
          ? 'The format-check terminal has been created.'
          : first
            ? '@Builder Execute the windowless fixture plan.'
            : delegated
              ? `Windowless delivery finished. [Original request](#orca-message-${encodeURIComponent(originalId)})`
              : 'Final handoff confirmed.'
  const reply = { type: 'agentMessage', id: randomUUID(), phase: 'final_answer', text }
  notify('item/started', { item: { ...reply, text: '' } })
  notify('item/agentMessage/delta', { itemId: reply.id, delta: text })
  notify('item/completed', { item: reply })
  notify('turn/completed', {
    turn: { ...turn, status: 'completed', items: [user, reply], error: null }
  })
  mark(text)
}
createInterface({ input: process.stdin }).on('line', (line) => {
  void handle(JSON.parse(line)).catch((error) => {
    console.error(error)
    process.exit(1)
  })
})
