import { resumeTaskWorkerStops } from './bot-task-worker-stop'
import { recordTaskDeliveryCommit } from './bot-task-delivery-commit'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { botGroupTurnItems } from '../../shared/bots/bot-group'
import {
  markProjectTaskRunUnverified,
  projectTaskWriters,
  settleProjectTaskRun
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { waitForStructuredAgentSessionRecovery } from '../runtime/agent-session/installation/structured-agent-session-runtime'
import type { BotGroupRuntime } from './bot-group-runtime'
import { requireStructuredHostUnlessShuttingDown } from './bot-structured-host'
import { noteBotGroupMemberReply } from './bot-group-latest'
import { resumeNextProjectTaskRun } from './bot-group-delivery'
import { recordTurnError } from './bot-group-turn-admission'
import { isHostShuttingDown } from '../startup/quit/host-shutdown-state'

const recoveries = new WeakMap<BotGroupRuntime, Promise<void>>()

export function reconcileProjectTaskRuns(
  groups: BotGroupRuntime,
  isCurrent: () => boolean
): Promise<void> {
  const active = recoveries.get(groups)
  if (active) {
    return active
  }
  const next = reconcileRuns(groups, isCurrent).finally(() => recoveries.delete(groups))
  recoveries.set(groups, next)
  return next
}

/** A lost completion notification is recovered from its journal; a missing process alone proves no outcome. */
async function reconcileRuns(groups: BotGroupRuntime, isCurrent: () => boolean): Promise<void> {
  const db = groups.runtime.getOrchestrationDb()
  if (isCurrent() && !isHostShuttingDown()) {
    // A confirmed worker stop may admit a new writer while recovery is in progress.
    const writers = projectTaskWriters(db)
    await resumeTaskWorkerStops(groups)
    if (!isCurrent() || isHostShuttingDown()) {
      return
    }
    if (!writers.length) {
      return
    }
    const host = await requireStructuredHostUnlessShuttingDown(groups.runtime)
    await waitForStructuredAgentSessionRecovery()
    for (const writer of writers) {
      if (!isCurrent() || isHostShuttingDown()) {
        return
      }
      if (groups.deliveries.has(writer.operationId)) {
        continue
      }
      const post = groups.store.operationMessage(writer.operationId)
      if (!post) {
        continue
      }
      const current = () => isCurrent() && !isHostShuttingDown()
      let sendNeverLanded = false
      try {
        const reads = await host.journalReads(writer.sessionId)
        const { snapshot } = await reads.operationWindow({
          operationIds: [writer.operationId],
          withoutToolOutput: true
        })
        const row = botGroupTurnItems(snapshot, writer.operationId).find(
          (item) => item.body.kind === 'turn'
        )
        if (row?.body.kind === 'turn' && row.body.state !== 'running') {
          if (groups.store.memberOf(writer.sessionId)) {
            await noteBotGroupMemberReply(groups.runtime, writer.sessionId, row.body.turnId)
          } else {
            settleProjectTaskRun(db, writer.operationId)
            groups.store.delivered([writer.operationId])
            resumeNextProjectTaskRun(groups, writer.groupId)
          }
          continue
        }
        const answer = await host.sendAnswer(writer.sessionId, writer.operationId)
        sendNeverLanded =
          !row &&
          writer.state === 'running' &&
          answer.kind === 'absent' &&
          groups.store.pendingContext(writer.operationId) !== null
        if (host.agentRunning(writer.sessionId)) {
          continue
        }
      } catch (error) {
        if (!isCurrent() || isHostShuttingDown()) {
          return
        }
        console.warn('[project-chats] could not reconcile a reserved run', error)
      }
      const artifact = await recordTaskDeliveryCommit(
        groups,
        writer.groupId,
        writer.operationId,
        current
      )
      if (!current()) {
        return
      }
      if (sendNeverLanded && artifact === 'absent') {
        continue
      }
      // A terminal notification may have settled this run while its artifact was being read.
      if (!markProjectTaskRunUnverified(db, writer.operationId)) {
        continue
      }
      recordTurnError(
        groups,
        post.id,
        writer.operationId,
        new BotFailureError('groupRunUnverified')
      )
      groups.changed(writer.groupId)
    }
  }
}
