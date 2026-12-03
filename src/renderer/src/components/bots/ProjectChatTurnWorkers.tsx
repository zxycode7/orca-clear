import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { useTranslate } from '@/i18n/use-translate'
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
  visible
}: {
  turn: BotGroupTurn
  hostId: ExecutionHostId
  visible: boolean
}) {
  const [open, setOpen] = useState(false)
  const t = useTranslate()
  const target = botHostTarget(hostId)
  const feed = useOrchestrationSessionsWorkers(target, open && visible ? [turn.sessionId] : [], {
    visible: open && visible
  })
  const workers = feed.get(turn.sessionId)
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger variant="chat">
        <ChevronRight aria-hidden="true" className="size-4 group-data-[state=open]:rotate-90" />
        {t('bots.activity.workers', 'Workers')} · {turn.workerDispatchIds?.length}
      </CollapsibleTrigger>
      <CollapsibleContent>
        {turn.workerDispatchIds?.map((id) => {
          const worker = workers?.find((row) => row.dispatchId === id)
          return (
            <WorkerActivityRow
              key={id}
              dispatchId={id}
              title={worker?.title ?? id}
              dot={null}
              running={!!worker && sessionWorkerIsRunning(worker)}
              worker={worker ?? null}
              coordinator={turn.botName}
              workspaceId={worker?.worktreeId ?? null}
              target={target}
              canStop={!!worker && !turn.revoked && canStopOrchestrationWorker(target)}
              onOpen={
                worker && !sessionWorkerNeverStarted(worker)
                  ? () => openOrchestrationWorker(worker, target)
                  : undefined
              }
            />
          )
        })}
      </CollapsibleContent>
    </Collapsible>
  )
}
