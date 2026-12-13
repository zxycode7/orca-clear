import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import { activeItemGates, effectiveAgendaBudget } from '../../shared/bots/project-agenda'
import { isAgendaParticipantAvailable } from '../../shared/bots/project-agenda-graph-validation'
import type { BotGroupRuntime } from './bot-group-runtime'
import {
  assignAgendaItems,
  commitAgendaState,
  readyAgendaAssignments,
  remainingAgendaTurnAllowance,
  type AgendaDispatch
} from './project-agenda-dispatch'
import {
  advanceAfterItemSettled,
  executeFrozenItemGates,
  type FinishAgendaTurnOptions
} from './project-agenda-gate-settlement'
import { agendaReview, isAgendaHeading, parseAgendaProposal } from './project-agenda-protocol'
import { settleAdversarialReviewerTurn } from './project-agenda-adversarial'
import { deserializeStructuredReview, readStagedAgendaAction } from './project-agenda-staging-store'

export {
  submitAdversarialCritique,
  type SubmittedAdversarialCritique
} from './project-agenda-adversarial'
export {
  approveAgenda,
  submitStructuredAgendaProposal,
  submitStructuredAgendaReport,
  submitStructuredAgendaReview,
  type ApproveAgendaGateOverride,
  type ApproveAgendaOptions
} from './project-agenda-approval'
export {
  approveAgendaAmendment,
  proposeAgendaAmendment,
  rejectAgendaAmendment
} from './project-agenda-amendment'
export {
  reconcileInterruptedAgendaGates,
  type AgendaGateRunnerFn,
  type FinishAgendaTurnOptions
} from './project-agenda-gate-settlement'

/** Called under the room queue. A receipt, its barrier transition and all owed deliveries commit together. */
export async function finishAgendaTurn(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  reply: string,
  bots: readonly Bot[],
  options: FinishAgendaTurnOptions = {}
): Promise<BotGroupMessage[] | null> {
  const now = options.now ?? Date.now()
  const staged = readStagedAgendaAction(groups, turn.operationId)
  const step = message.agendaStep
  if (!step) {
    if (
      message.author.kind !== 'owner' ||
      message.automationRun ||
      message.turns.length !== 1 ||
      room.conversationKind !== 'task' ||
      !turn.memberSessionId
    ) {
      return null
    }
    const proposal =
      staged?.kind === 'propose' ? staged.plan : parseAgendaProposal(reply, room, bots, turn)
    if (proposal && isAgendaParticipantAvailable(room, bots, proposal.lead, message.sequence)) {
      return commitAgendaState(groups, message, proposal, [], {
        id: message.id,
        op: turn.operationId,
        consumeStaged: staged?.kind === 'propose'
      })
    }
    return message.agendaDraft || reply.split(/\r?\n/u).some(isAgendaHeading) ? [] : null
  }

  const source = groups.store.message(step.plan)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== message.threadId) {
    return []
  }
  const plan = source.agenda
  let pending: AgendaDispatch[] = []

  if (step.item === undefined) {
    if (plan.phase === 'adversarial-review') {
      const outcome = await settleAdversarialReviewerTurn(
        groups,
        room,
        bots,
        source,
        plan,
        message,
        turn,
        now
      )
      if (!outcome.settled) {
        return []
      }
      return commitAgendaState(groups, source, plan, outcome.pending, {
        id: message.id,
        op: turn.operationId,
        consumeStaged: staged !== null,
        consumeCritique: outcome.consumeCritique
      })
    }
    if (
      plan.phase !== 'review' ||
      plan.reviewId !== message.id ||
      plan.lead.session !== turn.memberSessionId
    ) {
      return []
    }
    plan.turnsUsed = (plan.turnsUsed ?? 0) + 1
    const structuredReview =
      !turn.error && staged?.kind === 'review' && staged.planId === source.id
        ? deserializeStructuredReview(staged.review)
        : null
    plan.reviewReply = reply.trim()
      ? `reply:${turn.operationId}`
      : structuredReview
        ? `review:${turn.operationId}`
        : undefined

    const maxRepairRounds = effectiveAgendaBudget(plan).maxAutoRepairRounds
    const verdict = turn.error
      ? 'decision'
      : structuredReview
        ? structuredReview.verdict === 'repair'
          ? plan.round >= maxRepairRounds
            ? 'decision'
            : structuredReview.repairs
          : structuredReview.verdict
        : agendaReview(reply, plan)

    if (typeof verdict === 'string') {
      const canDeliver =
        verdict === 'deliver' &&
        plan.items.every((entry) => !entry.failed && entry.gateState !== 'failed')
      plan.phase = canDeliver ? 'delivered' : 'decision'
      if (!canDeliver) {
        plan.decisionReason = plan.round >= maxRepairRounds ? 'limit' : 'review'
      }
    } else if (remainingAgendaTurnAllowance(plan, now).exceeded) {
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
    } else {
      plan.firstReview = plan.reviewReply ?? message.id
      plan.round++
      for (const [index, reason] of verdict) {
        const entry = plan.items[index]
        entry.blocker = reason
        entry.priorReceipt = entry.receipt ?? entry.dispatch
        entry.dispatch = undefined
        entry.evidence = undefined
        entry.structuredSummary = undefined
        entry.artifactRefs = undefined
        entry.reported = false
        entry.failed = false
        entry.receipt = undefined
        if (activeItemGates(entry).length > 0) {
          entry.gateState = 'idle'
          entry.gateRetries = 0
        }
      }
      pending = await assignAgendaItems(
        groups,
        room,
        bots,
        source,
        plan,
        readyAgendaAssignments(plan),
        now
      )
    }
  } else {
    const item = plan.items[step.item]
    if (
      plan.phase !== 'working' ||
      !item ||
      item.reported ||
      item.dispatch !== message.id ||
      item.owner.session !== turn.memberSessionId
    ) {
      return []
    }
    plan.turnsUsed = (plan.turnsUsed ?? 0) + 1
    const structuredReport =
      staged?.kind === 'report' &&
      staged.planId === source.id &&
      staged.report.itemIndex === step.item
        ? staged.report
        : null

    let executorFailed: boolean
    if (structuredReport) {
      item.structuredSummary = structuredReport.summary
      item.evidence = structuredReport.summary.slice(0, 600)
      item.artifactRefs =
        structuredReport.artifacts.length > 0 ? structuredReport.artifacts : undefined
      item.receipt = reply.trim() ? `reply:${turn.operationId}` : `report:${turn.operationId}`
      executorFailed = Boolean(turn.error) || structuredReport.status !== 'ok'
      if (structuredReport.status !== 'ok') {
        item.blocker = structuredReport.summary.slice(0, 1200)
      }
    } else {
      item.receipt = reply.trim() ? `reply:${turn.operationId}` : undefined
      item.evidence = (turn.error || reply).trim().slice(0, 600) || undefined
      executorFailed = !reply.trim() || Boolean(turn.error)
    }

    const enabledGates = activeItemGates(item)
    if (!executorFailed && enabledGates.length > 0) {
      const workspacePath =
        options.workspacePath ?? turn.workspace?.path ?? room.taskWorkspace?.path
      pending = await executeFrozenItemGates(
        groups,
        room,
        bots,
        source,
        plan,
        step.item,
        workspacePath,
        options
      )
    } else {
      item.reported = true
      item.failed = executorFailed
      pending = await advanceAfterItemSettled(groups, room, bots, source, plan, now)
    }
  }

  return commitAgendaState(groups, source, plan, pending, {
    id: message.id,
    op: turn.operationId,
    consumeStaged: staged !== null
  })
}
