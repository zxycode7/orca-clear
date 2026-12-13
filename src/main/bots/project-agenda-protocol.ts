import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupTurn } from '../../shared/bots/bot-group'
import type { AgendaArtifactRef, ProjectAgenda } from '../../shared/bots/project-agenda'
import {
  resolveEligibleAgendaMember,
  validateAgendaDependencyGraph,
  validateRelativeWorkspacePath,
  validateVerificationGates
} from '../../shared/bots/project-agenda-graph-validation'
import {
  StructuredAgendaProposalPayloadSchema,
  StructuredAgendaReportPayloadSchema,
  StructuredAgendaReviewPayloadSchema,
  type StructuredReviewRepair
} from '../../shared/bots/project-agenda-rpc'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'

export {
  agendaReview,
  isAgendaHeading,
  parseAgendaProposal,
  proposalFormat,
  reviewFormat
} from './project-agenda-markdown-fallback'
export { validateStructuredAmendment } from './project-agenda-amendment-validation'

function formatZodIssue(error: {
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
}): string {
  const issue = error.issues[0]
  if (!issue) {
    return 'Invalid agenda payload.'
  }
  const path = issue.path.map(String).join('.')
  return path ? `${path}: ${issue.message}` : issue.message
}

export function validateStructuredProposal(
  rawPayload: unknown,
  room: BotGroup,
  bots: readonly Bot[],
  lead: Pick<BotGroupTurn, 'botId' | 'botName' | 'memberSessionId'>
): ProjectAgenda {
  const parsed = StructuredAgendaProposalPayloadSchema.safeParse(rawPayload)
  if (!parsed.success) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', formatZodIssue(parsed.error))
  }
  if (!lead.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Agenda proposal requires an active project room member session.'
    )
  }
  const leadMember = resolveEligibleAgendaMember(lead.botId, room, bots)
  if (leadMember.participant.session !== lead.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Lead member session no longer matches this project room.'
    )
  }

  const seenIds = new Set<string>()
  const items: ProjectAgenda['items'] = parsed.data.items.map((entry, index) => {
    const itemNumber = index + 1
    const id = entry.id?.trim() || `item-${itemNumber}`
    if (seenIds.has(id)) {
      throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Duplicate agenda item id "${id}".`, {
        details: { itemId: id }
      })
    }
    seenIds.add(id)
    const { participant } = resolveEligibleAgendaMember(entry.owner, room, bots)
    validateVerificationGates(entry.gates, `item #${itemNumber}`)
    return {
      id,
      owner: participant,
      task: entry.task.trim(),
      accept: entry.accept.trim(),
      ...(entry.after?.length ? { after: [...entry.after] } : {}),
      ...(entry.gates?.length ? { gates: entry.gates } : {})
    }
  })

  validateAgendaDependencyGraph(items)

  return {
    protocolVersion: 2,
    title: parsed.data.title.trim(),
    ...(parsed.data.summary?.trim() ? { summary: parsed.data.summary.trim() } : {}),
    lead: leadMember.participant,
    phase: 'draft',
    round: 0,
    turnsUsed: 0,
    ...(parsed.data.budget ? { budget: parsed.data.budget } : {}),
    items
  }
}

export type AgendaReportCaller = {
  botId: string
  memberSessionId: string
  messageId: string
}

export type ValidatedStructuredReport = {
  itemIndex: number
  itemNumber: number
  itemId: string
  status: 'ok' | 'blocked' | 'failed'
  summary: string
  artifacts: AgendaArtifactRef[]
}

export function validateStructuredReport(
  rawPayload: unknown,
  plan: ProjectAgenda,
  caller: AgendaReportCaller
): ValidatedStructuredReport {
  const parsed = StructuredAgendaReportPayloadSchema.safeParse(rawPayload)
  if (!parsed.success) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', formatZodIssue(parsed.error))
  }
  if (plan.phase !== 'working') {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Cannot submit item report while agenda phase is "${plan.phase}".`
    )
  }
  const selector = parsed.data.item
  const itemIndex =
    typeof selector === 'number'
      ? selector - 1
      : plan.items.findIndex((candidate) => candidate.id === selector)
  const item = plan.items[itemIndex]
  if (!item) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Unknown agenda item "${String(selector)}".`)
  }
  if (
    item.owner.id !== caller.botId ||
    item.owner.session !== caller.memberSessionId ||
    item.dispatch !== caller.messageId
  ) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Caller is not authorized to report on agenda item #${itemIndex + 1}.`,
      {
        remediation: 'Only the currently dispatched owner of an item may submit its report.',
        details: { itemNumber: itemIndex + 1 }
      }
    )
  }
  if (item.reported) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda item #${itemIndex + 1} has already been reported.`,
      { details: { itemNumber: itemIndex + 1 } }
    )
  }

  const artifacts = (parsed.data.artifacts ?? []).map((artifact) => {
    if (
      (artifact.kind === 'file' || artifact.kind === 'screenshot' || artifact.kind === 'log') &&
      !artifact.ref.startsWith('/') &&
      !/^[A-Za-z]:/.test(artifact.ref)
    ) {
      validateRelativeWorkspacePath(artifact.ref, `artifact "${artifact.kind}"`)
    } else if (artifact.ref.includes('\0') || artifact.ref.split(/[\\/]/).includes('..')) {
      throw new OrcaDiagnosticError(
        'E_WORKSPACE_BOUNDARY',
        `Artifact reference "${artifact.ref}" cannot contain parent path traversal.`
      )
    }
    return artifact
  })

  return {
    itemIndex,
    itemNumber: itemIndex + 1,
    itemId: item.id,
    status: parsed.data.status,
    summary: parsed.data.summary.trim(),
    artifacts
  }
}

export type ValidatedStructuredReview = {
  verdict: 'deliver' | 'repair' | 'decision'
  summary: string
  repairs: Map<number, string>
  rawRepairs: StructuredReviewRepair[]
  optionalPolish: string[]
}

export function validateStructuredReview(
  rawPayload: unknown,
  plan: ProjectAgenda,
  caller: AgendaReportCaller
): ValidatedStructuredReview {
  const parsed = StructuredAgendaReviewPayloadSchema.safeParse(rawPayload)
  if (!parsed.success) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', formatZodIssue(parsed.error))
  }
  if (
    plan.phase !== 'review' ||
    plan.reviewId !== caller.messageId ||
    plan.lead.id !== caller.botId ||
    plan.lead.session !== caller.memberSessionId
  ) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Only the agenda lead during an active review turn may submit a review verdict.'
    )
  }

  const rawRepairs = parsed.data.repairs ?? []
  const repairs = new Map<number, string>()

  if (parsed.data.verdict === 'deliver') {
    if (rawRepairs.length > 0) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        'A "deliver" verdict cannot include repair items.'
      )
    }
    if (plan.items.some((item) => item.failed || item.gateState === 'failed')) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        'Cannot deliver an agenda with failed items or failed required gates.',
        { remediation: 'Use verdict "repair" or "decision" when required items failed.' }
      )
    }
  }

  if (parsed.data.verdict === 'repair') {
    if (rawRepairs.length === 0) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        'A "repair" verdict requires at least one targeted item defect.'
      )
    }
    for (const defect of rawRepairs) {
      const index = defect.itemNumber - 1
      if (!plan.items[index]) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Review defect targets unknown agenda item #${defect.itemNumber}.`
        )
      }
      if (repairs.has(index)) {
        throw new OrcaDiagnosticError(
          'E_AGENDA_INVALID',
          `Review lists duplicate repair entry for item #${defect.itemNumber}.`
        )
      }
      const location = defect.filePath
        ? `${defect.filePath}${defect.line ? `:${defect.line}` : ''}`
        : undefined
      const parts = [
        `[${defect.category}]`,
        location ? `(${location})` : undefined,
        defect.evidence.trim(),
        defect.logPath ? `Log: ${defect.logPath}` : undefined
      ].filter(Boolean)
      repairs.set(index, parts.join(' ').slice(0, 1200))
    }
  }

  return {
    verdict: parsed.data.verdict,
    summary: parsed.data.summary.trim(),
    repairs,
    rawRepairs,
    optionalPolish: parsed.data.optionalPolish ?? []
  }
}
