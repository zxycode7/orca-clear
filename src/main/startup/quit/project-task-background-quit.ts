import { app } from 'electron'
import { mainProcessState as state } from '../main-process-state'
import {
  onProjectTaskRunReleased,
  projectTaskHostHasWork
} from '../../runtime/orchestration/db/bot-groups/project-task-run-ledger'

let unsubscribe: (() => void) | undefined
let scheduled = false

/** A windowless desktop still owns the local task. Finish the deferred quit when its final handoff settles. */
export function deferQuitForProjectTask(): boolean {
  const busy = () =>
    !!state.core.runtime && projectTaskHostHasWork(state.core.runtime.getExistingOrchestrationDb())
  if (state.isQuitting || !busy()) {
    return false
  }
  unsubscribe ??= onProjectTaskRunReleased(() => {
    if (scheduled) {
      return
    }
    scheduled = true
    setImmediate(() => {
      scheduled = false
      const closed = !state.mainWindow || state.mainWindow.isDestroyed()
      if (closed && !state.isQuitting && busy()) {
        return
      }
      unsubscribe?.()
      unsubscribe = undefined
      if (closed && !state.isQuitting) {
        app.quit()
      }
    })
  })
  return true
}
