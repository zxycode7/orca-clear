import { useContext, useMemo, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { toast } from 'sonner'
import type { BotGroupMessage } from '../../../../shared/bots/bot-group'
import type { BotGroupTranscript } from '../../../../shared/bots/bot-group-transcript'
import { agendaProgress, currentRoomAgenda } from '../../../../shared/bots/project-agenda'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { botErrorText } from '@/components/bots/bot-presentation'
import { useNativeChatExplicitFileOpener } from '@/components/native-chat/links/actions/use-native-chat-file-link-click'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botTarget, callBotRpc } from '@/lib/bot-hosts'
import { runtimeTargetEnvironmentId } from '@/runtime/rpc/targets/runtime-client-target'
import { AgendaAmendmentCard } from './AgendaAmendmentCard'
import { AgendaAssignments } from './AgendaAssignments'
import {
  buildApprovalPayloadOptions,
  buildRoomReviewerCandidates,
  createInitialDraftState,
  type DraftAgendaApprovalState
} from './agenda-draft-state'
import { AgendaDraftControls } from './AgendaDraftControls'
import { AgendaHeaderCard } from './AgendaHeaderCard'
import { AgendaReviewSummary } from './AgendaReviewSummary'
import { RoomNavigationContext } from './ConversationTabs'

export function ConversationAgenda({
  data,
  initialPlan,
  threadId,
  onRead
}: {
  data: BotGroupTranscript
  initialPlan?: string
  threadId?: string
  onRead: (id: string) => void
}) {
  const t = useTranslate()
  const { group, agendas } = data
  const bots = useBots()
  const nav = useContext(RoomNavigationContext)
  const offline = useBotHostOffline(group.hostId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selection, setSelection] = useState(initialPlan ?? '')
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftAgendaApprovalState>>({})

  const selected = agendas?.find((a) => a.id === selection) ?? currentRoomAgenda(agendas)
  const plan = selected?.agenda

  const workspace = group.taskWorkspace
  const fileOpenerContext = useMemo(
    () =>
      workspace
        ? {
            worktreeId: workspace.workspaceId,
            worktreePath: workspace.path,
            sourceTabId: '',
            runtimeEnvironmentId: runtimeTargetEnvironmentId(botTarget(group))
          }
        : null,
    [group, workspace]
  )
  const fileOpener = useNativeChatExplicitFileOpener(fileOpenerContext)

  const { candidates, implementers } = useMemo(
    () =>
      plan ? buildRoomReviewerCandidates(group, bots, plan) : { candidates: [], implementers: [] },
    [group, bots, plan]
  )

  const draftState = useMemo(() => {
    if (!selected || !plan) {
      return null
    }
    return draftEdits[selected.id] ?? createInitialDraftState(plan, candidates, implementers)
  }, [selected, plan, draftEdits, candidates, implementers])

  const handleJumpToLocation = (filePath: string, lineStart?: number) => {
    const location = lineStart ? `${filePath}:${lineStart}` : filePath
    if (fileOpener && workspace) {
      nav?.includeWorkspace(workspace.workspaceId)
      fileOpener.open(location, { destination: 'editor' })
      return
    }
    void navigator.clipboard?.writeText(location).then(() => {
      toast.success(t('agenda.copiedLocation', 'Copied {{location}}', { location }))
    })
  }

  const requestDraft = async () => {
    setBusy(true)
    setError('')
    try {
      await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
        groupId: group.id,
        threadId,
        revision: group.revision,
        messageId: createNonSecureContextUuid(),
        agendaAction: { kind: 'draft' },
        text: t(
          'agenda.requestPost',
          'Draft an agenda from our discussion, with an owner and acceptance criterion for each item.'
        )
      })
      setSelection('')
    } catch (e) {
      setError(botErrorText(e))
    }
    setBusy(false)
  }

  const confirmDraft = async () => {
    if (!selected || !plan || !draftState) {
      return
    }
    setBusy(true)
    setError('')
    try {
      const { budget, gateOverrides, adversarial } = buildApprovalPayloadOptions(plan, draftState)
      await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.agenda.approve', {
        groupId: group.id,
        threadId,
        revision: group.revision,
        messageId: createNonSecureContextUuid(),
        planId: selected.id,
        text: t(
          'agenda.confirmPost',
          'I confirm the assignments and acceptance criteria for {{title}}.',
          { title: plan.title }
        ),
        budget,
        ...(gateOverrides.length > 0 ? { gateOverrides } : {}),
        adversarial
      })
    } catch (e) {
      setError(botErrorText(e))
    }
    setBusy(false)
  }

  const phase = plan?.phase
  const progress = plan && agendaProgress(plan)
  const canSend = !busy && !offline && !group.archived && agendas !== undefined

  return (
    <div className="scrollbar-sleek flex min-h-0 flex-col gap-4 overflow-auto p-4">
      {agendas && agendas.length > 1 && selected && (
        <Select value={selected.id} onValueChange={setSelection}>
          <SelectTrigger size="sm" aria-label={t('agenda.title', 'Agenda')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {agendas.map((entry) => (
              <SelectItem value={entry.id} key={entry.id}>
                {entry.agenda.title}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {plan && selected && progress ? (
        <>
          <AgendaHeaderCard plan={plan} reported={progress.reported} total={progress.total} />

          {plan.pendingAmendment?.status === 'pending' && (
            <AgendaAmendmentCard
              group={group}
              threadId={threadId}
              planId={selected.id}
              amendment={plan.pendingAmendment}
              disabled={!canSend}
            />
          )}

          {plan.adversarial?.enabled && phase !== 'draft' && (
            <AgendaReviewSummary
              adversarial={plan.adversarial}
              phase={plan.phase}
              onJumpToLocation={handleJumpToLocation}
            />
          )}

          <AgendaAssignments
            key={selected.id}
            plan={plan}
            runs={data.projectRuns}
            group={group}
            threadId={threadId}
            planId={selected.id}
            onRead={onRead}
          />

          {phase === 'draft' && draftState && (
            <AgendaDraftControls
              plan={plan}
              candidates={candidates}
              implementers={implementers}
              state={draftState}
              onChange={(next) =>
                setDraftEdits((prev) => ({
                  ...prev,
                  [selected.id]: next
                }))
              }
            />
          )}

          {plan.firstReview && (
            <Button variant="ghost" size="sm" onClick={() => onRead(plan.firstReview!)}>
              {t('agenda.firstReview', 'Initial review')}
            </Button>
          )}
          {phase === 'draft' && (
            <Button
              disabled={
                !canSend ||
                (Boolean(draftState?.adversarialEnabled) &&
                  (draftState?.reviewers.length ?? 0) === 0)
              }
              onClick={() => void confirmDraft()}
            >
              {t('agenda.confirm', 'Confirm and assign')}
            </Button>
          )}
          {plan.reviewId && (
            <Button variant="outline" onClick={() => onRead(plan.reviewReply ?? plan.reviewId!)}>
              {t('agenda.review', 'Lead review')}
            </Button>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t(
            'agenda.empty',
            'Discuss the goal in chat, then ask the lead to draft the assignments here.'
          )}
        </p>
      )}
      <Button size="sm" variant="outline" disabled={!canSend} onClick={() => void requestDraft()}>
        <CalendarDays />
        {t('agenda.request', 'Request a draft agenda')}
      </Button>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
