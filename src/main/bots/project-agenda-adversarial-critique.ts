import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/bot-group'
import type {
  AdversarialLens,
  AdversarialVerdict,
  ProjectAgenda,
  ReviewFinding
} from '../../shared/bots/project-agenda'
import {
  isAgendaParticipantAvailable,
  validateRelativeWorkspacePath
} from '../../shared/bots/project-agenda-graph-validation'
import { StructuredAgendaCritiquePayloadSchema } from '../../shared/bots/project-agenda-rpc'
import { isReadOnlyProjectChatSession } from '../../shared/bots/project-chat-session-id'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import type { BotGroupRuntime } from './bot-group-runtime'
import {
  readStagedAdversarialCritique,
  stageAdversarialCritique
} from './project-agenda-adversarial-staging'
import {
  dispatchAgendaStep,
  remainingAgendaTurnAllowance,
  type AgendaDispatch
} from './project-agenda-dispatch'

export type SubmittedAdversarialCritique = {
  planId: string
  reviewerId: string
  lens: AdversarialLens
  verdict: AdversarialVerdict
  findings: ReviewFinding[]
  blockingCount: number
  warningCount: number
  nitCount: number
}

function validateFindingPath(filePath: string | undefined): string | undefined {
  if (!filePath) {
    return undefined
  }
  const trimmed = filePath.trim()
  if (!trimmed.startsWith('/') && !/^[A-Za-z]:/.test(trimmed)) {
    return validateRelativeWorkspacePath(trimmed, 'finding.filePath')
  }
  if (trimmed.includes('\0') || trimmed.split(/[\\/]/).includes('..')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Finding filePath "${trimmed}" cannot contain parent path traversal.`
    )
  }
  return trimmed
}

export function submitAdversarialCritique(
  groups: BotGroupRuntime,
  room: BotGroup,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  rawPayload: unknown,
  now = Date.now()
): SubmittedAdversarialCritique {
  const step = message.agendaStep
  if (!step || step.item !== undefined || !turn.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Adversarial critiques must be submitted during an active adversarial review turn.'
    )
  }
  if (!isReadOnlyProjectChatSession(turn.sessionId)) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Adversarial critiques require a strictly read-only reviewer session.'
    )
  }
  const source = groups.store.message(step.plan)
  if (!source?.agenda || source.groupId !== room.id || source.threadId !== message.threadId) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Agenda "${step.plan}" was not found.`)
  }
  const plan = source.agenda
  if (plan.phase !== 'adversarial-review' || !plan.adversarial?.enabled) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Agenda "${source.id}" is not currently in adversarial review (phase: ${plan.phase}).`
    )
  }
  const reviewer = plan.adversarial.reviewers.find(
    (entry) =>
      entry.dispatch === message.id &&
      entry.member.id === turn.botId &&
      entry.member.session === turn.memberSessionId
  )
  if (!reviewer || reviewer.reported) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Caller is not authorized to submit an active adversarial critique for this turn.'
    )
  }
  const parsed = StructuredAgendaCritiquePayloadSchema.safeParse(rawPayload)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const path = issue?.path.map(String).join('.')
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      path ? `${path}: ${issue?.message ?? 'invalid'}` : (issue?.message ?? 'Invalid critique.')
    )
  }
  if (parsed.data.planId !== source.id) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Active adversarial review belongs to plan "${source.id}", not "${parsed.data.planId}".`
    )
  }
  if (parsed.data.reviewerId && parsed.data.reviewerId !== reviewer.reviewerId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Turn belongs to reviewer "${reviewer.reviewerId}", not "${parsed.data.reviewerId}".`
    )
  }

  const findings: ReviewFinding[] = parsed.data.findings.map((entry, index) => {
    if (entry.itemNumber !== undefined && !plan.items[entry.itemNumber - 1]) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Finding references unknown agenda item #${entry.itemNumber}.`
      )
    }
    const filePath = validateFindingPath(entry.filePath)
    return {
      id: entry.id?.trim() || `${reviewer.reviewerId}-p${plan.adversarial!.passIndex}-${index + 1}`,
      reviewerId: reviewer.reviewerId,
      lens: reviewer.lens,
      severity: entry.severity,
      ...(entry.itemNumber !== undefined ? { itemNumber: entry.itemNumber } : {}),
      ...(filePath ? { filePath } : {}),
      ...(entry.lineStart !== undefined ? { lineStart: entry.lineStart } : {}),
      ...(entry.lineEnd !== undefined ? { lineEnd: entry.lineEnd } : {}),
      evidence: entry.evidence,
      ...(entry.requiredFix ? { requiredFix: entry.requiredFix } : {})
    }
  })

  const blockingCount = findings.filter((f) => f.severity === 'blocking').length
  const warningCount = findings.filter((f) => f.severity === 'warning').length
  const nitCount = findings.filter((f) => f.severity === 'nit').length
  if (parsed.data.verdict === 'approve' && blockingCount > 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'An "approve" verdict cannot include blocking findings.'
    )
  }
  if (parsed.data.verdict === 'request-changes' && blockingCount === 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'A "request-changes" verdict requires at least one blocking finding with concrete evidence.'
    )
  }

  stageAdversarialCritique(
    groups,
    turn.operationId,
    room.id,
    {
      planId: source.id,
      reviewerId: reviewer.reviewerId,
      lens: reviewer.lens,
      verdict: parsed.data.verdict,
      ...(parsed.data.summary ? { summary: parsed.data.summary } : {}),
      findings
    },
    now
  )
  return {
    planId: source.id,
    reviewerId: reviewer.reviewerId,
    lens: reviewer.lens,
    verdict: parsed.data.verdict,
    findings,
    blockingCount,
    warningCount,
    nitCount
  }
}

export async function settleAdversarialReviewerTurn(
  groups: BotGroupRuntime,
  room: BotGroup,
  bots: readonly Bot[],
  source: BotGroupMessage,
  plan: ProjectAgenda,
  message: BotGroupMessage,
  turn: BotGroupTurn,
  now: number
): Promise<{ settled: boolean; pending: AgendaDispatch[]; consumeCritique: boolean }> {
  if (plan.phase !== 'adversarial-review' || !plan.adversarial?.enabled) {
    return { settled: false, pending: [], consumeCritique: false }
  }
  const reviewer = plan.adversarial.reviewers.find(
    (entry) => entry.dispatch === message.id && entry.member.session === turn.memberSessionId
  )
  if (!reviewer || reviewer.reported) {
    return { settled: false, pending: [], consumeCritique: false }
  }

  plan.turnsUsed = (plan.turnsUsed ?? 0) + 1
  const staged = readStagedAdversarialCritique(groups, turn.operationId)
  if (
    !turn.error &&
    staged &&
    staged.planId === source.id &&
    staged.reviewerId === reviewer.reviewerId
  ) {
    reviewer.reported = true
    reviewer.failed = false
    reviewer.verdict = staged.verdict
    reviewer.note = staged.summary?.slice(0, 600) || undefined
    plan.adversarial.findings = [
      ...plan.adversarial.findings.filter(
        (existing) => existing.reviewerId !== reviewer.reviewerId
      ),
      ...staged.findings
    ]
  } else {
    // Degrade failed, timed-out, or unstructured reviewer turns to abstain — never fake approval.
    reviewer.reported = true
    reviewer.failed = true
    reviewer.verdict = 'abstain'
    reviewer.note = (
      turn.error?.trim() || 'Reviewer exited without submitting a structured critique.'
    ).slice(0, 600)
  }

  if (!plan.adversarial.reviewers.every((entry) => entry.reported)) {
    return { settled: true, pending: [], consumeCritique: staged !== null }
  }
  if (remainingAgendaTurnAllowance(plan, now).exceeded) {
    plan.phase = 'decision'
    plan.decisionReason = 'budget-exceeded'
    return { settled: true, pending: [], consumeCritique: staged !== null }
  }
  if (!isAgendaParticipantAvailable(room, bots, plan.lead, source.sequence)) {
    plan.phase = 'decision'
    plan.decisionReason = 'member'
    return { settled: true, pending: [], consumeCritique: staged !== null }
  }

  const review = await dispatchAgendaStep(groups, room, bots, source, plan)
  plan.reviewReply = undefined
  plan.reviewId = review.post.id
  plan.phase = 'review'
  plan.decisionReason = undefined
  return { settled: true, pending: [review], consumeCritique: staged !== null }
}
