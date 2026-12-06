import { RoomNavigationContext } from '@/components/messenger/ConversationTabs'
import { useContext, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botHostTarget } from '@/lib/bot-hosts'
import { openOrchestrationWorker } from '@/lib/open-orchestration-worker'
import { useOrchestrationSessionsWorkers } from '@/lib/orchestration-session-workers'
import { canStopOrchestrationWorker } from '@/lib/stop-orchestration-worker'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { BotGroupTurn } from '../../../../shared/bots/bot-group-schema'
import {
  sessionWorkerIsRunning,
  sessionWorkerNeverStarted
} from '../../../../shared/orchestration-session-workers'
import { WorkerActivityRow } from './WorkerActivityRow'

export function ProjectChatTurnWorkers({
  turn,
  hostId,
  visible,
  initialOpen = false
}: {
  turn: BotGroupTurn
  hostId: ExecutionHostId
  visible: boolean
  initialOpen?: boolean
}) {
  const [open, setOpen] = useState(initialOpen)
  const nav = useContext(RoomNavigationContext)
  const t = useTranslate()
  const offline = useBotHostOffline(hostId)
  const reading = open && visible && !offline
  const target = botHostTarget(hostId)
  const feed = useOrchestrationSessionsWorkers(target, reading ? [turn.sessionId] : [], {
    visible: reading
  })
  const workers = feed.get(turn.sessionId)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger variant="chat">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {t('bots.activity.workers', 'Workers')} · {turn.workerDispatchIds?.length}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {offline && (
          <p role="status" className="text-xs text-muted-foreground">
            {t('bots.upNext.hostOffline', '{{bot}}’s computer is offline', { bot: turn.botName })}
          </p>
        )}
        {turn.workerDispatchIds?.map((id) => {
          const worker = workers?.find((row) => row.dispatchId === id)
          return (
            <WorkerActivityRow
              key={id}
              dispatchId={id}
              title={worker?.title ?? id}
              dot={null}
              running={!offline && !!worker && sessionWorkerIsRunning(worker)}
              worker={worker ?? null}
              coordinator={turn.botName}
              workspaceId={worker?.worktreeId ?? null}
              target={target}
              canStop={!offline && !!worker && !turn.revoked && canStopOrchestrationWorker(target)}
              onOpen={
                !offline && worker && !sessionWorkerNeverStarted(worker)
                  ? () => {
                      if (worker.host !== 'remote' && worker.worktreeId) {
                        nav?.includeWorkspace(worker.worktreeId)
                      }
                      return openOrchestrationWorker(worker, target)
                    }
                  : undefined
              }
            />
          )
        })}
      </CollapsibleContent>
    </Collapsible>
  )
}
