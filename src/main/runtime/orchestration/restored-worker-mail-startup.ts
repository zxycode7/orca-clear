import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import type { OrcaRuntimeService } from '../orca-runtime'
import type { agentQuestionNotices } from '../rpc/methods/orchestration/messaging/agent-question-notices'
import type { OrchestrationDb } from './db/orchestration-db'

type AgentQuestionNoticeArgs = Parameters<typeof agentQuestionNotices>

export function startRestoredWorkerMailLazy(
  runtime: OrcaRuntimeService,
  db: OrchestrationDb,
  isCurrent: () => boolean
): void {
  void import('../rpc/methods/orchestration/messaging/settled-worker-follow-through')
    .then(({ continueRestoredWorkerMailSoon }) => {
      if (isCurrent()) {
        continueRestoredWorkerMailSoon(runtime, db, isCurrent)
      }
    })
    .catch((error) => console.warn('[orchestration] Restored worker mail startup failed:', error))
}

export async function notifyAgentQuestionLazy(
  runtime: OrcaRuntimeService,
  taker: AgentQuestionNoticeArgs[1],
  ids: AgentQuestionNoticeArgs[2],
  chat: AgentQuestionNoticeArgs[3]
): ReturnType<typeof agentQuestionNotices> {
  const { agentQuestionNotices: notify } =
    await import('../rpc/methods/orchestration/messaging/agent-question-notices')
  return notify(runtime, taker, ids, chat)
}

/** Opening an existing ledger also restores queued group handoffs when no client ever reconnects. */
export function scheduleExistingBotWorkRestore(runtime: OrcaRuntimeService): void {
  const restore = setImmediate(() => {
    if (isHostShuttingDown() || !runtime.bots.enabled() || !runtime.bots.list().length) {
      return
    }
    try {
      runtime.getExistingOrchestrationDb()
    } catch (error) {
      console.warn('[project-chats] could not restore the host task ledger', error)
    }
  })
  restore.unref()
}
