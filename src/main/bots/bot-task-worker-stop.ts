import {
  pendingTaskWorkerStops,
  settleTaskWorkerStop,
  type WorkerStopRequest
} from '../runtime/orchestration/db/bot-groups/project-task-worker-stops'
import { resumeNextProjectTaskRun } from './bot-group-delivery'
import { mapWithConcurrency } from '../../shared/concurrency/map-with-concurrency'
import { isHelperStopDone } from '../../shared/orchestration/workers/orchestration-worker-stop-receipt'
import { hashCanonical } from '../runtime/rpc/orchestration/mutations/orchestration-mutation-receipt'
import type { BotGroupRuntime } from './bot-group-runtime'

export async function stopTaskWorkers(groups: BotGroupRuntime, requests: WorkerStopRequest[]) {
  if (!requests.length) {
    return []
  }
  const conn = groups.runtime.getOrchestrationDb()
  const { stopWorkerAndHelpers } =
    await import('../runtime/rpc/methods/orchestration/worker/worker-stop')
  const results = await mapWithConcurrency(
    requests,
    4,
    async ({ dispatchId, groupId, requestId }) => {
      try {
        const receipt = await stopWorkerAndHelpers(groups.runtime, dispatchId, {
          callerFingerprint: `project-task-stop:${groupId}`,
          method: 'orchestration.workerStop',
          requestId,
          payloadHash: hashCanonical({ dispatch: dispatchId })
        })
        const done =
          (receipt.alreadySettled || receipt.state === 'stopped') &&
          !receipt.helperStopError &&
          !receipt.helpers?.some((helper) => !isHelperStopDone(helper))
        if (done) {
          settleTaskWorkerStop(conn, { dispatchId, groupId, requestId })
        }
        return {
          dispatchId,
          ok: done,
          state: receipt.state,
          detail:
            receipt.helperStopError ?? receipt.lastError ?? receipt.warning ?? receipt.helperWarning
        }
      } catch (error) {
        return {
          dispatchId,
          ok: false,
          detail: error instanceof Error ? error.message : String(error)
        }
      }
    }
  )
  for (const groupId of new Set(requests.map((request) => request.groupId))) {
    groups.changed(groupId)
    resumeNextProjectTaskRun(groups, groupId)
  }
  return results
}

export function resumeTaskWorkerStops(groups: BotGroupRuntime) {
  return stopTaskWorkers(groups, pendingTaskWorkerStops(groups.runtime.getOrchestrationDb()))
}
