// A fixed 40 × 1 KiB burst per terminal, after the driver releases the barrier.
const fs = require('node:fs')
const path = require('node:path')
const dir = process.env.ORCA_BENCH_REPLAY_DIR
const slot = process.env.ORCA_BENCH_REPLAY_SLOT
const payload = 'x'.repeat(984)
fs.writeFileSync(path.join(dir, `ready-${slot}`), '')
let counter = 0
const timer = setInterval(() => {
  if (!fs.existsSync(path.join(dir, 'burst'))) {
    return
  }
  counter++
  process.stdout.write(`task-chat-${slot}-${counter} ${payload}\r\n`)
  if (counter === 1) {
    fs.writeFileSync(path.join(dir, `began-${slot}`), '')
  }
  if (counter === 40) {
    clearInterval(timer)
    process.stdout.write(`TASK_CHAT_BURST_DONE_${slot}\r\n`)
    fs.writeFileSync(path.join(dir, `done-${slot}`), '')
    process.stdin.resume()
  }
}, 100)
