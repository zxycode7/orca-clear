import { pauseRoomAgendas } from './project-agenda-runtime'
import { reserveTaskWorkerStops } from '../runtime/orchestration/db/bot-groups/project-task-worker-stops'
import { stopTaskWorkers } from './bot-task-worker-stop'
import {
  openProjectTaskRuns,
  settleProjectTaskRun
} from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import { recordTurnError } from './bot-group-turn-admission'
import { BotFailureError } from '../../shared/bots/bot-failure-copy'
import { botGroupRemoteKey, botGroupRoom } from '../../shared/bots/bot-group'
import { structuredAgentSessionPayloadFingerprint } from '../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { requireStructuredHost } from './bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'

/** The cutoff and the cancels are one room operation, so a send at the new revision cannot start
 *  a turn that a late cancel then stops. */
export function stopBotGroup(
  groups: BotGroupRuntime,
  groupId: string,
  botId?: string,
  threadId?: string
) {
  return runKeyedSerializedOperation(groups.queues, groupId, async () => {
    const group = groups.store.get(groupId)
    const previous = botGroupRoom(group, threadId)
    const sequence = groups.store.roomMessages(groupId, threadId, 1)[0]?.sequence ?? 0
    const stopping = (member: { botId: string }) => !botId || member.botId === botId
    const members = previous.members.map((member) =>
      stopping(member) ? { ...member, stoppedThroughSequence: sequence } : member
    )
    // Remote members can't be stopped from here: their unanswered asks only say so.
    for (const message of groups.store.roomMessages(groupId, threadId, 40)) {
      const stops = (ask: NonNullable<typeof message.remoteAsks>[number]) =>
        !ask.reply && !ask.stopped && stopping({ botId: botGroupRemoteKey(ask) })
      if (message.remoteAsks?.some(stops)) {
        groups.store.update({
          ...message,
          remoteAsks: message.remoteAsks.map((ask) =>
            stops(ask) ? { ...ask, stopped: true as const } : ask
          )
        })
      }
    }
    let workers: ReturnType<typeof reserveTaskWorkerStops> = []
    groups.store.transaction(() => {
      groups.store.put({
        ...group,
        revision: group.revision + 1,
        ...(threadId
          ? {
              threads: group.threads?.map((thread) =>
                thread.id === threadId ? { ...thread, members } : thread
              )
            }
          : { members })
      })
      if (group.projectId) {
        pauseRoomAgendas(groups, groupId, threadId, (who) => !botId || who.id === botId)
        workers = reserveTaskWorkerStops(
          groups.runtime.getOrchestrationDb(),
          groupId,
          threadId,
          botId,
          sequence
        )
      }
    })
    groups.changed(group.id)
    const host = await requireStructuredHost(groups.runtime)
    const sessions = group.projectId
      ? []
      : previous.members.filter(stopping).map((member) => member.sessionId)
    if (group.projectId) {
      const db = groups.runtime.getOrchestrationDb()
      groups.store.transaction(() => {
        for (const run of openProjectTaskRuns(db, groupId)) {
          const owner = groups.store.memberOf(run.sessionId)
          if (!owner || owner.threadId !== threadId || !stopping(owner.member)) {
            continue
          }
          if (run.state === 'pending') {
            const post = groups.store.operationMessage(run.operationId)
            if (post) {
              recordTurnError(
                groups,
                post.id,
                run.operationId,
                new BotFailureError('groupTurnInactive')
              )
            }
            groups.store.delivered([run.operationId])
            settleProjectTaskRun(db, run.operationId)
          } else if (host.deps.store.getConversation(run.sessionId)) {
            sessions.push(run.sessionId)
          }
        }
      })
    }
    const [results, workerStops] = await Promise.all([
      Promise.all(
        sessions.map((sessionId) =>
          host.cancel(
            { callerKey: `bot-group-stop:${groupId}` },
            {
              envelope: {
                sessionId,
                clientOperationId: mintAgentSessionOperationId(Date.now()),
                expectedRuntimeFence:
                  host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence,
                payloadFingerprint: structuredAgentSessionPayloadFingerprint({
                  method: 'agentSession.cancel',
                  sessionId,
                  fields: {}
                })
              }
            }
          )
        )
      ),
      stopTaskWorkers(groups, workers)
    ])
    return {
      results: [
        ...results,
        ...workerStops
          .filter((worker) => !worker.ok || worker.detail)
          .map((worker) => ({
            ok: false as const,
            refusal: {
              message:
                worker.detail ?? `Stop could not be confirmed for worker ${worker.dispatchId}.`
            }
          }))
      ],
      ...(workerStops.length ? { workerStops } : {})
    }
  })
}
