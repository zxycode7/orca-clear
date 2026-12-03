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

/** A lost completion notification is recovered from its journal; a missing process alone proves no outcome. */
export async function reconcileProjectTaskRuns(
  groups: BotGroupRuntime,
  isCurrent: () => boolean
): Promise<void> {
  const db = groups.runtime.getOrchestrationDb()
  if (isCurrent() && !isHostShuttingDown()) {
    // Reconciliation itself may admit new work; only inspect runs that predate this recovery.
    const writers = projectTaskWriters(db)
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
        if (
          writer.state === 'running' &&
          answer.kind === 'absent' &&
          groups.store.pendingContext(writer.operationId) !== null
        ) {
          // An authoritative journal and mutation receipt both say the reserved send never landed.
          continue
        }
        if (host.agentRunning(writer.sessionId)) {
          continue
        }
      } catch (error) {
        if (!isCurrent() || isHostShuttingDown()) {
          return
        }
        console.warn('[project-chats] could not reconcile a reserved run', error)
      }
      markProjectTaskRunUnverified(db, writer.operationId)
      recordTurnError(
        groups,
        post.id,
        writer.operationId,
        new Error(
          'Execution outcome requires verification. Further writes in this workspace are waiting.'
        )
      )
      groups.changed(writer.groupId)
    }
  }
}
