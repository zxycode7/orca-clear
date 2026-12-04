import { subscribeSystemPowerLifecycle, getSystemPowerState } from '../power/system-power-lifecycle'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { unsettledProjectTaskGroupIds } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './bot-group-runtime'

/** A sleeping machine retains its assignments. Reconcile on its own host before dispatching any held work. */
export function watchProjectTaskWake(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  isCurrent: () => boolean
): void {
  let subscribed = false
  let recovery = Promise.resolve()
  const canRun = () => isCurrent() && !isHostShuttingDown() && getSystemPowerState() === 'awake'
  const stop = subscribeSystemPowerLifecycle({
    onSuspend: () => {},
    onResume: () => {
      if (!subscribed) {
        return
      }
      if (!canRun() || !unsettledProjectTaskGroupIds(db).length) {
        return
      }
      recovery = recovery
        .then(async () => {
          const { reconcileProjectTaskRuns } = await import('./bot-task-run-recovery')
          if (!canRun()) {
            return
          }
          const groups = runtimeBotGroups(runtime)
          await reconcileProjectTaskRuns(groups, canRun)
          if (canRun()) {
            groups.resumePending(true)
          }
        })
        .catch((error) =>
          console.warn('[project-chats] could not resume assignments after waking', error)
        )
    }
  })
  subscribed = true
  db.onClose(stop)
}
