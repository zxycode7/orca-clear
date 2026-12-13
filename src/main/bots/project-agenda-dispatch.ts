import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import {
  activeItemGates,
  agendaBudgetExceededReason,
  type ProjectAgenda
} from '../../shared/bots/project-agenda'
import { isAgendaParticipantAvailable } from '../../shared/bots/project-agenda-graph-validation'
import type { GateRepairContext } from './bot-task-turn'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import { ensureParallelItemWorkspace } from './bot-task-workspace'
import { consumeStagedAdversarialCritique } from './project-agenda-adversarial-staging'
import { consumeStagedAgendaAction } from './project-agenda-staging-store'
import { formatAgendaStepText } from './project-agenda-step-payload'

export type AgendaDispatch = {
  post: Omit<BotGroupMessage, 'sequence'>
  contexts: Map<string, string>
}

export function hasInFlightAgendaItems(plan: ProjectAgenda): boolean {
  return plan.items.some((entry) => Boolean(entry.dispatch && !entry.reported))
}

export function readyAgendaAssignments(plan: ProjectAgenda): number[] {
  const heldByAmendment = new Set(
    plan.pendingAmendment?.status === 'pending'
      ? plan.pendingAmendment.updateItems.map((entry) => entry.itemNumber)
      : []
  )
  return plan.items.flatMap((item, index) =>
    !heldByAmendment.has(index + 1) &&
    !item.reported &&
    !item.dispatch &&
    item.gateState !== 'running' &&
    (item.after ?? []).every((depNumber) => {
      const parent = plan.items[depNumber - 1]
      return Boolean(
        parent?.reported &&
        !parent.failed &&
        parent.gateState !== 'failed' &&
        parent.gateState !== 'running'
      )
    })
      ? [index]
      : []
  )
}

export function remainingAgendaTurnAllowance(
  plan: ProjectAgenda,
  now = Date.now()
): { allowed: number | null; exceeded: 'turns' | 'duration' | null } {
  const exceeded = agendaBudgetExceededReason(plan, now)
  if (exceeded) {
    return { allowed: 0, exceeded }
  }
  const maxTotalTurns = plan.budget?.maxTotalTurns
  if (maxTotalTurns === undefined) {
    return { allowed: null, exceeded: null }
  }
  const inFlightItems = plan.items.filter((entry) =>
    Boolean(entry.dispatch && !entry.reported)
  ).length
  const inFlightReviewers =
    plan.phase === 'adversarial-review'
      ? (plan.adversarial?.reviewers.filter((entry) => Boolean(entry.dispatch && !entry.reported))
          .length ?? 0)
      : 0
  const remaining = maxTotalTurns - (plan.turnsUsed ?? 0) - inFlightItems - inFlightReviewers
  return remaining <= 0 ? { allowed: 0, exceeded: 'turns' } : { allowed: remaining, exceeded: null }
}

function attachGateRepairContext(
  contexts: Map<string, string>,
  gateRepair: GateRepairContext | undefined
): Map<string, string> {
  if (!gateRepair) {
    return contexts
  }
  const updated = new Map<string, string>()
  for (const [opId, raw] of contexts) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        updated.set(opId, JSON.stringify({ ...parsed, gateRepair }))
        continue
      }
    } catch {
      // Preserve raw context if non-JSON.
    }
    updated.set(opId, raw)
  }
  return updated
}

export async function dispatchAgendaStep(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  item?: number,
  options: { idSuffix?: string; gateRepair?: GateRepairContext } = {}
): Promise<AgendaDispatch> {
  const assignment = item === undefined ? undefined : plan.items[item]
  const who = assignment?.owner ?? plan.lead
  const { turns, contexts } = await reserveGroupTurns(groups, room, source.threadId, bots, [who.id])
  const baseId = `agenda:${source.id}:${plan.round}:${item ?? 'review'}`
  const id = options.idSuffix ? `${baseId}:${options.idSuffix}` : baseId

  const text = formatAgendaStepText(source, plan, item)

  return {
    post: {
      id,
      text,
      turns: assignment ? turns.map((turn) => ({ ...turn, agendaItem: true as const })) : turns,
      groupId: room.id,
      threadId: source.threadId,
      taskId: room.id,
      rootRequestId: source.id,
      rootSequence: source.sequence,
      agendaStep: { plan: source.id, item },
      author: { kind: 'bot', id: plan.lead.id, name: plan.lead.name },
      createdAt: Date.now()
    },
    contexts: attachGateRepairContext(contexts, options.gateRepair)
  }
}

export async function assignAgendaItems(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  indices: number[],
  now = Date.now()
): Promise<AgendaDispatch[]> {
  if (!indices.length) {
    plan.phase = 'decision'
    plan.decisionReason = plan.items.some((item) => item.failed && item.gateState === 'failed')
      ? 'gate-failed'
      : 'dependency'
    return []
  }

  const allowance = remainingAgendaTurnAllowance(plan, now)
  if (allowance.exceeded) {
    if (!hasInFlightAgendaItems(plan)) {
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
    }
    return []
  }

  const selected =
    allowance.allowed === null ? indices : indices.slice(0, Math.max(0, allowance.allowed))
  if (selected.length === 0) {
    if (!hasInFlightAgendaItems(plan)) {
      plan.phase = 'decision'
      plan.decisionReason = 'budget-exceeded'
    }
    return []
  }

  const canAllocateSubWorktrees =
    room.taskWorkspace?.kind === 'git' &&
    typeof groups.runtime.showRepo === 'function' &&
    typeof groups.runtime.createManagedWorktree === 'function'
  const writableSelectedCount = selected.filter((index) => {
    const member = room.members.find((m) => m.botId === plan.items[index].owner.id)
    return member?.profile?.readOnly !== true
  }).length
  const pending: AgendaDispatch[] = []
  for (const index of selected) {
    if (!isAgendaParticipantAvailable(room, bots, plan.items[index].owner, source.sequence)) {
      plan.phase = 'decision'
      plan.decisionReason = 'member'
      return []
    }
    const work = await dispatchAgendaStep(groups, room, bots, source, plan, index)
    const item = plan.items[index]
    const member = room.members.find((m) => m.botId === item.owner.id)
    const readOnly = member?.profile?.readOnly === true
    if (canAllocateSubWorktrees && !readOnly && writableSelectedCount > 1 && work.post.turns[0]) {
      const allocation = await ensureParallelItemWorkspace({
        groups,
        groupId: room.id,
        planId: source.id,
        itemId: item.id,
        operationId: work.post.turns[0].operationId,
        readOnly,
        concurrentWritableCount: writableSelectedCount,
        round: plan.round + 1,
        topologyOrder: index
      })
      if (allocation.kind === 'sub-worktree') {
        work.post.turns[0] = { ...work.post.turns[0], workspace: allocation.workspace }
        item.subWorktree = { branch: allocation.entry.branch, status: allocation.entry.status }
      }
    }
    pending.push(work)
  }
  for (const work of pending) {
    const item = plan.items[work.post.agendaStep!.item!]
    item.dispatch = work.post.id
    item.receipt = undefined
    item.reported = false
    item.failed = false
    if (activeItemGates(item).length > 0 && item.gateState === undefined) {
      item.gateState = 'idle'
    }
  }
  plan.phase = 'working'
  plan.decisionReason = undefined
  return pending
}

export function commitAgendaState(
  groups: BotGroupRuntime,
  source: BotGroupMessage,
  plan: ProjectAgenda,
  pending: AgendaDispatch[],
  completed?: { id: string; op: string; consumeStaged?: boolean; consumeCritique?: boolean }
): BotGroupMessage[] {
  const posted: BotGroupMessage[] = []
  groups.store.transaction(() => {
    groups.store.update({ ...groups.store.message(source.id)!, agenda: plan })
    if (completed) {
      const post = groups.store.message(completed.id)!
      groups.store.update({
        ...post,
        turns: post.turns.map((turn) =>
          turn.operationId === completed.op ? { ...turn, handedOff: [] } : turn
        )
      })
      if (completed.consumeStaged) {
        consumeStagedAgendaAction(groups, completed.op)
      }
      if (completed.consumeCritique) {
        consumeStagedAdversarialCritique(groups, completed.op)
      }
    }
    for (const entry of pending) {
      posted.push(groups.store.append(entry.post, entry.contexts))
    }
  })
  return posted
}
