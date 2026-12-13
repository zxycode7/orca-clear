import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import { effectiveAgendaBudget, type ProjectAgenda } from '../../shared/bots/project-agenda'
import { isAgendaParticipantAvailable } from '../../shared/bots/project-agenda-graph-validation'
import type { GateRepairContext } from './bot-task-turn'
import type { BotGroupRuntime } from './bot-group-runtime'
import { dispatchAdversarialReview } from './project-agenda-adversarial'
import {
  assignAgendaItems,
  commitAgendaState,
  dispatchAgendaStep,
  hasInFlightAgendaItems,
  readyAgendaAssignments,
  remainingAgendaTurnAllowance,
  type AgendaDispatch
} from './project-agenda-dispatch'
import {
  formatFailedGatesBlocker,
  runItemVerificationGates,
  type ItemVerificationGatesResult,
  type RunItemVerificationGatesOptions
} from './project-agenda-gate-runner'
import { roomAgendas } from './room-agendas'

export type AgendaGateRunnerFn = (
  options: RunItemVerificationGatesOptions
) => Promise<ItemVerificationGatesResult>

export type FinishAgendaTurnOptions = {
  workspacePath?: string
  artifactBaseDir?: string
  now?: number
  runGates?: AgendaGateRunnerFn
}

export async function advanceAfterItemSettled(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  now: number
): Promise<AgendaDispatch[]> {
  if (plan.items.every((entry) => entry.reported)) {
    if (plan.pendingAmendment?.status === 'pending') {
      plan.phase = 'decision'
      plan.decisionReason = 'amendment'
      return []
    }
    if (plan.items.some((entry) => entry.failed && entry.gateState === 'failed')) {
      plan.phase = 'decision'
      plan.decisionReason = 'gate-failed'
      return []
    }
    if (remainingAgendaTurnAllowance(plan, now).exceeded) {
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
      return []
    }
    if (
      plan.adversarial?.enabled &&
      plan.adversarial.reviewers.length > 0 &&
      plan.items.every((entry) => !entry.failed && entry.gateState !== 'failed')
    ) {
      const outcome = dispatchAdversarialReview(room, bots, source, plan, now)
      if (outcome.kind === 'dispatched') {
        return outcome.pending
      }
    }
    if (isAgendaParticipantAvailable(room, bots, plan.lead, source.sequence)) {
      const review = await dispatchAgendaStep(groups, room, bots, source, plan)
      plan.reviewReply = undefined
      plan.reviewId = review.post.id
      plan.phase = 'review'
      plan.decisionReason = undefined
      return [review]
    }
    plan.phase = 'decision'
    plan.decisionReason = 'member'
    return []
  }

  const ready = readyAgendaAssignments(plan)
  if (ready.length > 0) {
    return assignAgendaItems(groups, room, bots, source, plan, ready, now)
  }
  if (!hasInFlightAgendaItems(plan)) {
    if (plan.pendingAmendment?.status === 'pending') {
      plan.phase = 'decision'
      plan.decisionReason = 'amendment'
    } else if (plan.items.some((entry) => entry.failed && entry.gateState === 'failed')) {
      plan.phase = 'decision'
      plan.decisionReason = 'gate-failed'
    } else {
      plan.phase = 'decision'
      plan.decisionReason = 'dependency'
    }
  }
  return []
}

export async function executeFrozenItemGates(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  itemIndex: number,
  workspacePath: string | undefined,
  options: FinishAgendaTurnOptions
): Promise<AgendaDispatch[]> {
  const now = options.now ?? Date.now()
  const item = plan.items[itemIndex]
  const gates = item.gates ?? []
  const attempt = (item.gateRetries ?? 0) + 1
  const budget = effectiveAgendaBudget(plan)

  // Durable checkpoint before external gate execution so crash recovery never skips required gates.
  item.gateState = 'running'
  groups.store.update({ ...groups.store.message(source.id)!, agenda: plan })

  const runner = options.runGates ?? runItemVerificationGates
  const result = await runner({
    gates,
    attempt,
    workspacePath,
    groupId: room.id,
    planId: source.id,
    itemId: item.id,
    maxItemTimeoutMs: budget.maxItemTimeoutMs,
    artifactBaseDir: options.artifactBaseDir
  })

  item.gateReceipts = [...(item.gateReceipts ?? []), ...result.receipts]

  if (result.allRequiredPassed) {
    item.gateState = 'passed'
    item.reported = true
    item.failed = false
    item.blocker = undefined
    return advanceAfterItemSettled(groups, room, bots, source, plan, now)
  }

  const blocker = formatFailedGatesBlocker(
    gates,
    result.failedRequiredReceipts,
    options.artifactBaseDir
  )
  const currentRetries = item.gateRetries ?? 0
  if (currentRetries < budget.maxItemGateRetries) {
    if (remainingAgendaTurnAllowance(plan, now).exceeded) {
      item.gateState = 'failed'
      item.reported = true
      item.failed = true
      item.blocker = blocker
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
      return []
    }
    if (!isAgendaParticipantAvailable(room, bots, item.owner, source.sequence)) {
      item.gateState = 'failed'
      item.reported = true
      item.failed = true
      item.blocker = blocker
      plan.phase = 'decision'
      plan.decisionReason = 'member'
      return []
    }
    const nextRetry = currentRetries + 1
    item.gateRetries = nextRetry
    item.gateState = 'failed'
    item.reported = false
    item.failed = false
    item.priorReceipt = item.receipt ?? item.dispatch
    item.receipt = undefined
    item.blocker = blocker

    const gateById = new Map(gates.map((gate) => [gate.id, gate]))
    const gateRepair: GateRepairContext = {
      planId: source.id,
      itemNumber: itemIndex + 1,
      attempt: nextRetry,
      maxRetries: budget.maxItemGateRetries,
      failures: result.failedRequiredReceipts.map((receipt) => ({
        gateId: receipt.gateId,
        label: gateById.get(receipt.gateId)?.label ?? receipt.gateId,
        status: receipt.status === 'timed-out' ? 'timed-out' : 'failed',
        ...(receipt.exitCode !== undefined ? { exitCode: receipt.exitCode } : {}),
        summary: receipt.summary,
        logPath: result.logAbsolutePaths.get(receipt.gateId) ?? receipt.logArtifactPath
      }))
    }
    const repair = await dispatchAgendaStep(groups, room, bots, source, plan, itemIndex, {
      idSuffix: `gate-${nextRetry}`,
      gateRepair
    })
    item.dispatch = repair.post.id
    return [repair]
  }

  item.gateState = 'failed'
  item.reported = true
  item.failed = true
  item.blocker = blocker
  return advanceAfterItemSettled(groups, room, bots, source, plan, now)
}

/** Re-runs frozen gates left in `running` state after a host crash/restart without skipping required gates. */
export async function reconcileInterruptedAgendaGates(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  options: FinishAgendaTurnOptions & { threadId?: string } = {}
): Promise<BotGroupMessage[]> {
  const posted: BotGroupMessage[] = []
  for (const entry of roomAgendas(groups, room.id, options.threadId, true)) {
    if (entry.agenda.phase !== 'working') {
      continue
    }
    const source = groups.store.message(entry.id)
    if (!source?.agenda) {
      continue
    }
    const plan = source.agenda
    for (let index = 0; index < plan.items.length; index++) {
      const item = plan.items[index]
      if (item.gateState !== 'running' || item.reported) {
        continue
      }
      const workspacePath = options.workspacePath ?? room.taskWorkspace?.path
      const pending = await executeFrozenItemGates(
        groups,
        room,
        bots,
        source,
        plan,
        index,
        workspacePath,
        options
      )
      posted.push(...commitAgendaState(groups, source, plan, pending))
    }
  }
  return posted
}
