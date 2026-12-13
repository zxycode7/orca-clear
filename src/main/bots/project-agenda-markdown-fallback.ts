import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupTurn } from '../../shared/bots/bot-group'
import { effectiveAgendaBudget, type ProjectAgenda } from '../../shared/bots/project-agenda'

export const proposalFormat =
  'Discuss the outcome with the person. For multi-member work with several deliverables, propose a room agenda before delegating. Prefer the structured CLI: `orca bot agenda propose --file <plan.json> --json` (or `--stdin`) with JSON `{ title, summary?, items: [{ owner, task, accept, after?, gates? }], budget? }`. Legacy Markdown fallback if CLI is unavailable: end the reply with "## Agenda · <title>" (or "## 日程 · <title>") followed only by "- [ ] @Exact member name | deliverable | observable acceptance criterion" (optionally "| after #1,#3"). Use the person’s language. The host waits for the person to confirm.'

export const reviewFormat =
  'Review all receipts and verification gate outcomes against the agreed acceptance criteria. Lead with the conclusion, evidence anchors, and list optional polish separately. Prefer the structured CLI: `orca bot agenda review --plan <plan-id> --verdict deliver|repair|decision --file <review.json> --json` (or `--stdin`). Legacy Markdown fallback: end with a standalone **已交付** or **Delivered** when every required outcome is acceptable; only for a material missed requirement or blocking defect, end with "- [!] #1 | requirement | observed evidence and required fix" (requirement / 需求未满足 or blocking-defect / 阻塞缺陷); otherwise ask the person to decide. Never delegate by mention or peer mail.'

export function isAgendaHeading(line: string): boolean {
  return line.startsWith('## Agenda · ') || line.startsWith('## 日程 · ')
}

const repairCategories = new Set(['requirement', 'blocking-defect', '需求未满足', '阻塞缺陷'])

export function parseAgendaProposal(
  reply: string,
  room: BotGroup,
  bots: readonly Bot[],
  lead: BotGroupTurn
): ProjectAgenda | null {
  const lines = reply.trim().split(/\r?\n/u)
  const heading = lines.findLastIndex(isAgendaHeading)
  if (heading === -1 || !lead.memberSessionId) {
    return null
  }
  const title = lines[heading].slice(lines[heading].indexOf(' · ') + 3).trim()
  const rows = lines.slice(heading + 1).filter((line) => line.trim())
  if (!title || title.length > 160 || !rows.length || rows.length > 64) {
    return null
  }
  const items: ProjectAgenda['items'] = []
  for (const line of rows) {
    const fields =
      /^- \[ \] @([^|]+)\|([^|]+)\|([^|]+)(?:\|\s*after\s+(#\d+(?:\s*,\s*#\d+)*))?\s*$/iu.exec(
        line.trim()
      )
    if (!fields) {
      return null
    }
    const [, rawName, rawTask, rawAccept, dependencies] = fields
    const [name, task, accept] = [rawName, rawTask, rawAccept].map((value) => value.trim())
    const after = dependencies?.match(/\d+/gu)?.map(Number)
    if (
      after &&
      (after.some((n) => n < 1 || n > items.length) || new Set(after).size !== after.length)
    ) {
      return null
    }
    const matches = bots.filter(
      (bot) => bot.name === name && !bot.paused && room.members.some((m) => m.botId === bot.id)
    )
    const bot = matches[0]
    const member = room.members.find((m) => m.botId === bot?.id)
    if (
      matches.length !== 1 ||
      !member?.profile ||
      !task ||
      !accept ||
      task.length > 600 ||
      accept.length > 600
    ) {
      return null
    }
    items.push({
      id: `item-${items.length + 1}`,
      owner: { id: member.botId, name, session: member.sessionId },
      task,
      accept,
      ...(after && { after })
    })
  }
  return {
    protocolVersion: 1,
    title,
    summary: lines.slice(0, heading).join('\n').trim().slice(0, 900) || undefined,
    lead: { id: lead.botId, name: lead.botName, session: lead.memberSessionId },
    phase: 'draft',
    round: 0,
    items
  }
}

export function agendaReview(reply: string, plan: ProjectAgenda) {
  const lines = reply
    .trim()
    .split(/\r?\n/u)
    .map((line) => line.trim())
  const delivered = (line: string) => ['**已交付**', '**Delivered**', '[DELIVER]'].includes(line)
  const issues = lines.filter((line) => line.startsWith('- [!]'))
  if (
    !issues.length &&
    delivered(lines.at(-1) ?? '') &&
    lines.slice(0, -1).some(Boolean) &&
    plan.items.every((item) => !item.failed && item.gateState !== 'failed')
  ) {
    return 'deliver'
  }
  const maxRepairRounds = effectiveAgendaBudget(plan).maxAutoRepairRounds
  if (!issues.length || plan.round >= maxRepairRounds || lines.some(delivered)) {
    return 'decision'
  }
  const repairs = new Map<number, string>()
  for (const line of issues) {
    const match = /^- \[!\] #(\d+)\s*\|\s*([^|]+)\|\s*(.+)$/u.exec(line)
    const index = Number(match?.[1]) - 1
    if (
      !match ||
      !repairCategories.has(match[2].trim()) ||
      !plan.items[index] ||
      repairs.has(index) ||
      match[3].length > 1200
    ) {
      return 'decision'
    }
    repairs.set(index, match[3])
  }
  return repairs
}
