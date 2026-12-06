import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import {
  ProjectAgendaSchema,
  type ProjectAgenda,
  type RoomAgenda
} from '../../shared/bots/project-agenda'
import type { BotGroupRuntime } from './bot-group-runtime'
import { reserveGroupTurns } from './bot-group-turn-reservation'
import { agendaReview, parseAgendaProposal } from './project-agenda-protocol'

export function roomAgendas(
  groups: BotGroupRuntime,
  groupId: string,
  threadId?: string,
  activeOnly = false
): RoomAgenda[] {
  const db = groups.runtime.getOrchestrationDb().db
  const scope = activeOnly
    ? "AND json_extract(record,'$.agenda.phase') IN ('draft','working','review')"
    : 'ORDER BY sequence DESC LIMIT 24'
  return db
    .prepare(`SELECT id, json_extract(record,'$.agenda') AS agenda, json_extract(record,'$.turns[0].operationId') AS op FROM bot_group_messages
    WHERE group_id=? AND coalesce(json_extract(record,'$.threadId'),'')=? AND json_type(record,'$.agenda')='object' ${scope}`)
    .all(groupId, threadId ?? '')
    .map((row) => ({
      id: String(row.id),
      operationId: typeof row.op === 'string' ? row.op : undefined,
      agenda: ProjectAgendaSchema.parse(JSON.parse(String(row.agenda)))
    }))
}

export function pauseRoomAgendas(
  groups: BotGroupRuntime,
  groupId: string,
  threadId: string | undefined,
  affected: (who: ProjectAgenda['lead']) => boolean
) {
  for (const { id, agenda } of roomAgendas(groups, groupId, threadId, true)) {
    if (affected(agenda.lead) || agenda.items.some((i) => !i.reported && affected(i.owner))) {
      groups.store.update({
        ...groups.store.message(id)!,
        agenda: { ...agenda, phase: 'decision' }
      })
    }
  }
}

type Dispatch = { post: Omit<BotGroupMessage, 'sequence'>; contexts: Map<string, string> }

function available(room: BotGroup, bots: readonly Bot[], who: ProjectAgenda['lead'], seq: number) {
  return (
    !room.archived &&
    room.members.some(
      (m) =>
        m.botId === who.id && m.sessionId === who.session && (m.stoppedThroughSequence ?? 0) < seq
    ) &&
    bots.some((b) => b.id === who.id && !b.paused)
  )
}

async function dispatch(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  item?: number
): Promise<Dispatch> {
  const assignment = item === undefined ? undefined : plan.items[item]
  const who = assignment?.owner ?? plan.lead
  const { turns, contexts } = await reserveGroupTurns(groups, room, source.threadId, bots, [who.id])
  const id = `agenda:${source.id}:${plan.round}:${item ?? 'review'}`
  const text = assignment
    ? [
        plan.title,
        plan.summary,
        assignment.task,
        `Acceptance: ${assignment.accept}`,
        assignment.blocker && `Fix this observed failure: ${assignment.blocker}`
      ]
        .filter(Boolean)
        .join('\n')
    : JSON.stringify({
        goal: source.text,
        title: plan.title,
        items: plan.items.map((entry, i) => ({
          number: i + 1,
          task: entry.task,
          acceptance: entry.accept,
          by: entry.owner.name,
          receipt: entry.receipt ?? entry.dispatch,
          failed: entry.failed,
          blocker: entry.blocker
        }))
      })
  return {
    post: {
      id,
      text,
      turns: assignment ? turns.map((t) => ({ ...t, agendaItem: true as const })) : turns,
      groupId: room.id,
      threadId: source.threadId,
      taskId: room.id,
      rootRequestId: source.id,
      rootSequence: source.sequence,
      agendaStep: { plan: source.id, item },
      author: { kind: 'bot', id: plan.lead.id, name: plan.lead.name },
      createdAt: Date.now()
    },
    contexts
  }
}

async function assignItems(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  indices: number[]
) {
  const pending: Dispatch[] = []
  for (const i of indices) {
    if (!available(room, bots, plan.items[i].owner, source.sequence)) {
      plan.phase = 'decision'
      return []
    }
    const work = await dispatch(groups, room, bots, source, plan, i)
    pending.push(work)
  }
  for (const work of pending) {
    const item = plan.items[work.post.agendaStep!.item!]
    item.dispatch = work.post.id
    item.receipt = undefined
    item.reported = false
    item.failed = false
  }
  plan.phase = 'working'
  return pending
}

function commitAgenda(
  groups: BotGroupRuntime,
  source: BotGroupMessage,
  plan: ProjectAgenda,
  pending: Dispatch[],
  completed?: { id: string; op: string }
): BotGroupMessage[] {
  const posted: BotGroupMessage[] = []
  groups.store.transaction(() => {
    groups.store.update({ ...groups.store.message(source.id)!, agenda: plan })
    if (completed) {
      const post = groups.store.message(completed.id)!
      groups.store.update({
        ...post,
        turns: post.turns.map((t) => (t.operationId === completed.op ? { ...t, handedOff: [] } : t))
      })
    }
    for (const entry of pending) {
      posted.push(groups.store.append(entry.post, entry.contexts))
    }
  })
  return posted
}

export async function approveAgenda(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  threadId: string | undefined,
  planId: string,
  confirmation: Omit<BotGroupMessage, 'sequence'>
) {
  const source = groups.store.message(planId)
  if (
    !source?.agenda ||
    source.groupId !== room.id ||
    source.threadId !== threadId ||
    source.agenda.phase !== 'draft'
  ) {
    throw new Error('This agenda is no longer awaiting confirmation in this chat.')
  }
  const plan = source.agenda
  if (
    ![plan.lead, ...plan.items.map((item) => item.owner)].every((who) =>
      available(room, bots, who, source.sequence)
    )
  ) {
    throw new Error('The room membership or availability changed. Ask for an updated agenda.')
  }
  const pending = await assignItems(
    groups,
    room,
    bots,
    source,
    plan,
    plan.items.map((_, i) => i)
  )
  let receipt!: BotGroupMessage
  let posted!: BotGroupMessage[]
  groups.store.transaction(() => {
    receipt = groups.store.append(confirmation)
    posted = commitAgenda(groups, source, plan, pending)
  })
  return { receipt, posted }
}

/** Called under the room queue. A receipt, its barrier transition and all owed deliveries commit together. */
export async function finishAgendaTurn(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  reply: string,
  bots: readonly Bot[]
): Promise<BotGroupMessage[] | null> {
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
    const proposal = parseAgendaProposal(reply, room, bots, turn)
    if (proposal && available(room, bots, proposal.lead, message.sequence)) {
      return commitAgenda(groups, message, proposal, [], { id: message.id, op: turn.operationId })
    }
    return message.agendaDraft || /^## (?:Agenda|日程) · /mu.test(reply) ? [] : null
  }
  const source = groups.store.message(step.plan)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== message.threadId) {
    return []
  }
  const plan = source.agenda
  let pending: Dispatch[] = []
  if (step.item === undefined) {
    if (
      plan.phase !== 'review' ||
      plan.reviewId !== message.id ||
      plan.lead.session !== turn.memberSessionId
    ) {
      return []
    }
    plan.reviewReply = reply.trim() ? `reply:${turn.operationId}` : undefined
    const verdict = agendaReview(reply, plan)
    if (typeof verdict === 'string') {
      plan.phase = verdict === 'deliver' ? 'delivered' : 'decision'
    } else {
      plan.round++
      for (const [i, reason] of verdict) {
        plan.items[i].blocker = reason
      }
      pending = await assignItems(groups, room, bots, source, plan, [...verdict.keys()])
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
    item.receipt = reply.trim() ? `reply:${turn.operationId}` : undefined
    item.reported = true
    item.failed = !reply.trim() || !!turn.error
    if (plan.items.every((i) => i.reported)) {
      if (available(room, bots, plan.lead, source.sequence)) {
        const review = await dispatch(groups, room, bots, source, plan)
        plan.reviewReply = undefined
        plan.reviewId = review.post.id
        plan.phase = 'review'
        pending = [review]
      } else {
        plan.phase = 'decision'
      }
    }
  }
  return commitAgenda(groups, source, plan, pending, { id: message.id, op: turn.operationId })
}
