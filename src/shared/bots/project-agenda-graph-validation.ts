import type { Bot } from '../bot-types'
import { OrcaDiagnosticError } from '../errors/orca-diagnostic-error'
import type { BotGroup, BotGroupMember } from './bot-group'
import type {
  AgendaAmendmentItemUpdate,
  AgendaAmendmentNewItem,
  ProjectAgendaItem,
  ProjectAgendaParticipant
} from './project-agenda'

export {
  validateRelativeWorkspacePath,
  validateVerificationGates
} from './project-agenda-gate-validation'

const MAX_AGENDA_ITEMS = 64

type DependencyNode = {
  id?: string
  after?: readonly number[]
}

function findCyclePath(nodes: readonly DependencyNode[]): number[] {
  const state = new Uint8Array(nodes.length + 1)
  const stack: number[] = []

  const dfs = (current: number): number[] | null => {
    state[current] = 1
    stack.push(current)
    for (const dep of nodes[current - 1]?.after ?? []) {
      if (state[dep] === 1) {
        return [...stack.slice(stack.indexOf(dep)), dep]
      }
      if (state[dep] === 0) {
        const cycle = dfs(dep)
        if (cycle) {
          return cycle
        }
      }
    }
    stack.pop()
    state[current] = 2
    return null
  }

  for (let node = 1; node <= nodes.length; node++) {
    if (state[node] === 0) {
      const cycle = dfs(node)
      if (cycle) {
        return cycle
      }
    }
  }
  return []
}

/** Validates arbitrary-numbered DAG edges with Kahn's algorithm and returns a 1-based topological order. */
export function validateAgendaDependencyGraph(items: readonly DependencyNode[]): number[] {
  if (items.length === 0) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Agenda must include at least one item.')
  }
  if (items.length > MAX_AGENDA_ITEMS) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda cannot exceed ${MAX_AGENDA_ITEMS} items.`,
      { details: { count: items.length, max: MAX_AGENDA_ITEMS } }
    )
  }

  const dependents = Array.from({ length: items.length + 1 }, (): number[] => [])
  const inDegree = new Int32Array(items.length + 1)

  for (let index = 0; index < items.length; index++) {
    const itemNumber = index + 1
    const after = items[index]?.after
    if (!after?.length) {
      continue
    }
    const seen = new Set<number>()
    for (const dep of after) {
      if (!Number.isInteger(dep) || dep < 1 || dep > items.length) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Agenda item #${itemNumber} references out-of-range prerequisite #${dep}.`,
          { details: { itemNumber, dependency: dep, totalItems: items.length } }
        )
      }
      if (seen.has(dep)) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Agenda item #${itemNumber} lists duplicate prerequisite #${dep}.`,
          { details: { itemNumber, dependency: dep } }
        )
      }
      if (dep === itemNumber) {
        const cycle = `#${itemNumber} -> #${itemNumber}`
        throw new OrcaDiagnosticError(
          'E_AGENDA_CYCLE',
          `Agenda item #${itemNumber} cannot depend on itself (${cycle}).`,
          { details: { itemNumber, cycle } }
        )
      }
      seen.add(dep)
      dependents[dep].push(itemNumber)
      inDegree[itemNumber]++
    }
  }

  const queue: number[] = []
  for (let node = 1; node <= items.length; node++) {
    if (inDegree[node] === 0) {
      queue.push(node)
    }
  }

  const order: number[] = []
  for (let head = 0; head < queue.length; head++) {
    const current = queue[head]
    order.push(current)
    for (const next of dependents[current]) {
      inDegree[next]--
      if (inDegree[next] === 0) {
        queue.push(next)
      }
    }
  }

  if (order.length !== items.length) {
    const cycle = findCyclePath(items)
      .map((n) => `#${n}`)
      .join(' -> ')
    throw new OrcaDiagnosticError(
      'E_AGENDA_CYCLE',
      cycle
        ? `Agenda contains a circular dependency: ${cycle}.`
        : 'Agenda contains a circular task dependency.',
      { details: cycle ? { cycle } : undefined }
    )
  }

  return order
}

export function validateAgendaAmendmentGraph(
  existingItems: readonly ProjectAgendaItem[],
  addItems: readonly AgendaAmendmentNewItem[],
  updateItems: readonly AgendaAmendmentItemUpdate[]
): number[] {
  const totalCount = existingItems.length + addItems.length
  if (totalCount > MAX_AGENDA_ITEMS) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Amended agenda cannot exceed ${MAX_AGENDA_ITEMS} items.`,
      { details: { count: totalCount, max: MAX_AGENDA_ITEMS } }
    )
  }

  const updatesByNumber = new Map<number, AgendaAmendmentItemUpdate>()
  for (const update of updateItems) {
    if (update.itemNumber < 1 || update.itemNumber > existingItems.length) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Amendment targets unknown agenda item #${update.itemNumber}.`,
        { details: { itemNumber: update.itemNumber, totalItems: existingItems.length } }
      )
    }
    if (updatesByNumber.has(update.itemNumber)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Amendment updates agenda item #${update.itemNumber} more than once.`,
        { details: { itemNumber: update.itemNumber } }
      )
    }
    const existing = existingItems[update.itemNumber - 1]
    if (existing.reported || existing.gateState === 'passed') {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Cannot modify completed agenda item #${update.itemNumber}.`,
        {
          remediation: 'Add a follow-up item instead of mutating completed nodes.',
          details: { itemNumber: update.itemNumber }
        }
      )
    }
    if (existing.gateState === 'running') {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Cannot modify agenda item #${update.itemNumber} while verification gates are running.`,
        { details: { itemNumber: update.itemNumber } }
      )
    }
    if (existing.dispatch && !existing.failed) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Cannot modify in-flight agenda item #${update.itemNumber}.`,
        {
          remediation: 'Only unexecuted agenda items may be modified while an agenda is running.',
          details: { itemNumber: update.itemNumber }
        }
      )
    }
    updatesByNumber.set(update.itemNumber, update)
  }

  const mergedIds = new Set<string>()
  const mergedNodes: DependencyNode[] = existingItems.map((item, index) => {
    const update = updatesByNumber.get(index + 1)
    const id = item.id ?? `item-${index + 1}`
    mergedIds.add(id)
    return {
      id,
      after: update && update.after !== undefined ? update.after : item.after
    }
  })

  for (let offset = 0; offset < addItems.length; offset++) {
    const addition = addItems[offset]
    const id = addition.id ?? `item-${existingItems.length + offset + 1}`
    if (mergedIds.has(id)) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Amended agenda item id "${id}" collides with an existing item.`,
        { details: { itemId: id } }
      )
    }
    mergedIds.add(id)
    mergedNodes.push({ id, after: addition.after })
  }

  return validateAgendaDependencyGraph(mergedNodes)
}

export type EligibleAgendaMember = {
  participant: ProjectAgendaParticipant
  member: BotGroupMember
  bot: Bot
}

export function resolveEligibleAgendaMember(
  selector: string,
  room: BotGroup,
  bots: readonly Bot[]
): EligibleAgendaMember {
  const key = selector.trim()
  if (!key) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Agenda owner cannot be empty.')
  }
  const byId = bots.find(
    (bot) => bot.id === key && room.members.some((member) => member.botId === bot.id)
  )
  const matches = byId
    ? [byId]
    : bots.filter(
        (bot) => bot.name === key && room.members.some((member) => member.botId === bot.id)
      )
  if (matches.length === 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda owner "${key}" is not a member of this project room.`,
      { details: { owner: key } }
    )
  }
  if (matches.length > 1) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda owner "${key}" matches multiple members; specify a unique bot id.`,
      { details: { owner: key } }
    )
  }
  const bot = matches[0]
  if (bot.paused) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda owner "${bot.name}" is currently paused.`,
      { details: { owner: bot.name } }
    )
  }
  const member = room.members.find((entry) => entry.botId === bot.id)
  if (!member?.profile) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda owner "${bot.name}" does not have an active task profile in this room.`,
      { details: { owner: bot.name } }
    )
  }
  return {
    participant: { id: member.botId, name: bot.name, session: member.sessionId },
    member,
    bot
  }
}

export function isAgendaParticipantAvailable(
  room: BotGroup,
  bots: readonly Bot[],
  who: ProjectAgendaParticipant,
  rootSequence: number
): boolean {
  return (
    !room.archived &&
    room.members.some(
      (member) =>
        member.botId === who.id &&
        member.sessionId === who.session &&
        (member.stoppedThroughSequence ?? 0) < rootSequence
    ) &&
    bots.some((bot) => bot.id === who.id && !bot.paused)
  )
}
