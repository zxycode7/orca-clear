import type { SubWorktreeMergeStatus } from './bot-task-workspace'
import type {
  AdversarialLens,
  AdversarialVerdict,
  AgendaItemGateState,
  GateExecutionReceipt,
  ProjectAgenda,
  ReviewFindingSeverity
} from './project-agenda'

type Translate = (key: string, fallback: string) => string

export function agendaPhaseLabel(t: Translate, value: NonNullable<ProjectAgenda['phase']>) {
  switch (value) {
    case 'draft':
      return t('agenda.draft', 'Awaiting confirmation')
    case 'working':
      return t('agenda.working', 'In progress')
    case 'adversarial-review':
      return t('agenda.adversarialReview', 'Adversarial review')
    case 'review':
      return t('agenda.review', 'Lead review')
    case 'delivered':
      return t('agenda.delivered', 'Delivered')
    case 'decision':
      return t('agenda.decision', 'Needs your decision')
  }
}

export function agendaDecisionLabel(
  t: Translate,
  value: NonNullable<ProjectAgenda['decisionReason']>
) {
  switch (value) {
    case 'member':
      return t('agenda.memberUnavailable', 'A participant is unavailable. Review the assignments.')
    case 'review':
      return t(
        'agenda.reviewDecision',
        'The lead could not confirm delivery. Read the review before continuing.'
      )
    case 'limit':
      return t(
        'agenda.limit',
        'The repair round is complete. Decide whether to accept the result or request more work.'
      )
    case 'dependency':
      return t('agenda.dependencyFailure', 'A prerequisite failed. Dependent work is paused.')
    case 'gate-failed':
      return t(
        'agenda.gateFailed',
        'A required verification gate failed after automatic retries. Inspect the gate log before continuing.'
      )
    case 'budget-exceeded':
      return t(
        'agenda.budgetExceeded',
        'The agenda reached its configured turn or time budget. Review completed work before continuing.'
      )
    case 'amendment':
      return t(
        'agenda.amendmentPending',
        'A proposed agenda change requires your confirmation before continuing.'
      )
  }
}

export function agendaGateStateLabel(t: Translate, value: AgendaItemGateState) {
  switch (value) {
    case 'idle':
      return t('agenda.gateIdle', 'Pending verification')
    case 'running':
      return t('agenda.gateRunning', 'Running verification gates')
    case 'passed':
      return t('agenda.gatePassed', 'Verification passed')
    case 'failed':
      return t('agenda.gateFailedState', 'Verification failed')
  }
}

export function agendaGateReceiptStatusLabel(t: Translate, value: GateExecutionReceipt['status']) {
  switch (value) {
    case 'passed':
      return t('agenda.gateStatusPassed', 'Passed')
    case 'failed':
      return t('agenda.gateStatusFailed', 'Failed')
    case 'timed-out':
      return t('agenda.gateStatusTimedOut', 'Timed out')
    case 'skipped':
      return t('agenda.gateStatusSkipped', 'Skipped')
  }
}

export function adversarialLensLabel(t: Translate, lens: AdversarialLens) {
  switch (lens) {
    case 'architecture-correctness':
      return t('agenda.lensArchitecture', 'Architecture & correctness')
    case 'security-reliability':
      return t('agenda.lensSecurity', 'Security & reliability')
    case 'spec-and-tests':
      return t('agenda.lensSpecTests', 'Spec & verification')
    case 'visual-ux':
      return t('agenda.lensVisualUx', 'Visual & UX')
  }
}

export function adversarialHeterogeneityLabel(t: Translate, heterogeneous: boolean) {
  return heterogeneous
    ? t('agenda.heterogeneousCoverage', 'Heterogeneous coverage')
    : t('agenda.sameModelCheck', 'Same-model independent check')
}

export function adversarialVerdictLabel(t: Translate, verdict: AdversarialVerdict | undefined) {
  switch (verdict) {
    case 'approve':
      return t('agenda.verdictApprove', 'Approved')
    case 'request-changes':
      return t('agenda.verdictRequestChanges', 'Changes requested')
    case 'abstain':
      return t('agenda.verdictAbstain', 'Abstained')
    default:
      return t('agenda.verdictPending', 'Reviewing')
  }
}

export function reviewFindingSeverityLabel(t: Translate, severity: ReviewFindingSeverity) {
  switch (severity) {
    case 'blocking':
      return t('agenda.severityBlocking', 'Blocking')
    case 'warning':
      return t('agenda.severityWarning', 'Warning')
    case 'nit':
      return t('agenda.severityNit', 'Nit')
  }
}

export function subWorktreeStatusLabel(t: Translate, status: SubWorktreeMergeStatus) {
  switch (status) {
    case 'active':
      return t('agenda.subWorktreeActive', 'Isolated branch')
    case 'queued-merge':
      return t('agenda.subWorktreeQueuedMerge', 'Queued to merge')
    case 'merging':
      return t('agenda.subWorktreeMerging', 'Merging')
    case 'merged':
      return t('agenda.subWorktreeMerged', 'Merged')
    case 'conflict':
      return t('agenda.subWorktreeConflict', 'Merge conflict')
    case 'abandoned':
      return t('agenda.subWorktreeAbandoned', 'Abandoned')
  }
}
