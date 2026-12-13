import type { EvidenceBundle } from '../../shared/bots/evidence-bundle'
import type { AgendaDecisionReason, ProjectAgenda } from '../../shared/bots/project-agenda'

export const NEEDS_YOU_MAX_TITLE_CHARS = 240
export const NEEDS_YOU_MAX_SUMMARY_CHARS = 1200

const DECISION_SUMMARIES: Readonly<Partial<Record<AgendaDecisionReason, string>>> = {
  'budget-exceeded': 'Execution budget limit reached · review progress to continue or stop',
  review: 'Review escalated findings · manual decision required before delivery',
  limit: 'Auto-repair limit reached · manual decision required',
  dependency: 'Task dependency blocked · manual resolution required',
  member: 'Assigned member unavailable · reassign or stop agenda'
}

export function sanitizeNeedsYouLine(
  raw: string | undefined,
  fallback: string,
  maxChars: number
): string {
  const collapsed = (raw ?? '').replace(/\s+/gu, ' ').trim()
  return (collapsed || fallback).slice(0, maxChars)
}

export function hasPendingApprovalAmendment(agenda: ProjectAgenda): boolean {
  return (
    agenda.phase !== 'delivered' &&
    agenda.pendingAmendment?.requiresApproval === true &&
    agenda.pendingAmendment.status === 'pending'
  )
}

export function summarizeAgendaDraft(agenda: ProjectAgenda): string {
  if (agenda.summary?.trim()) {
    return sanitizeNeedsYouLine(agenda.summary, agenda.title, NEEDS_YOU_MAX_SUMMARY_CHARS)
  }
  const count = agenda.items.length
  return `${count} ${count === 1 ? 'task' : 'tasks'} ready for confirmation and dispatch`
}

export function summarizeAgendaDecision(agenda: ProjectAgenda): string {
  if (
    agenda.decisionReason === 'amendment' ||
    (agenda.phase !== 'decision' && hasPendingApprovalAmendment(agenda))
  ) {
    return sanitizeNeedsYouLine(
      agenda.pendingAmendment?.reason,
      'Agenda amendment requires approval',
      NEEDS_YOU_MAX_SUMMARY_CHARS
    )
  }
  if (agenda.decisionReason === 'gate-failed') {
    const failed = agenda.items.filter((i) => i.failed === true || i.gateState === 'failed').length
    return failed > 0
      ? `Verification gates failed on ${failed} ${failed === 1 ? 'item' : 'items'} after retries`
      : 'Verification gates failed after retries · decision required'
  }
  const known = agenda.decisionReason ? DECISION_SUMMARIES[agenda.decisionReason] : undefined
  if (known) {
    return known
  }
  return hasPendingApprovalAmendment(agenda)
    ? sanitizeNeedsYouLine(
        agenda.pendingAmendment?.reason,
        'Agenda amendment requires approval',
        NEEDS_YOU_MAX_SUMMARY_CHARS
      )
    : 'Agenda requires manual decision'
}

export function summarizeEvidenceBundle(bundle: EvidenceBundle): string {
  const { filesChanged, additions, deletions } = bundle.changeStats
  const parts = [
    `${filesChanged} ${filesChanged === 1 ? 'file' : 'files'} (+${additions}/-${deletions})`
  ]
  if (bundle.gateMatrix.length > 0) {
    const passed = bundle.gateMatrix.filter((entry) => entry.status === 'passed').length
    parts.push(`${passed}/${bundle.gateMatrix.length} gates passed`)
  }
  if (bundle.verdict === 'needs-attention') {
    parts.push('attention warnings present')
  }
  if (bundle.commitSha) {
    parts.push(bundle.commitSha.slice(0, 7))
  }
  return sanitizeNeedsYouLine(
    parts.join(' · '),
    'Evidence bundle ready for review',
    NEEDS_YOU_MAX_SUMMARY_CHARS
  )
}

export function selectActiveEvidenceBundles<
  T extends { groupId: string; bundle: EvidenceBundle; accepted?: boolean; dismissed?: boolean }
>(entries: readonly T[]): T[] {
  const latestByPlan = new Map<string, T>()
  const standalone: T[] = []

  for (const entry of entries) {
    // Blocked bundles cannot be accepted and belong to decision-required escalation, never evidence-ready.
    if (entry.accepted === true || entry.dismissed === true || entry.bundle.verdict === 'blocked') {
      continue
    }
    if (!entry.bundle.planId) {
      standalone.push(entry)
      continue
    }
    const key = `${entry.groupId}\u0000${entry.bundle.planId}`
    const existing = latestByPlan.get(key)
    const newer =
      !existing ||
      entry.bundle.generatedAt > existing.bundle.generatedAt ||
      (entry.bundle.generatedAt === existing.bundle.generatedAt &&
        entry.bundle.bundleId < existing.bundle.bundleId)
    if (newer) {
      latestByPlan.set(key, entry)
    }
  }
  return [...latestByPlan.values(), ...standalone]
}
