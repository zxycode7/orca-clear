import type { ProjectAgenda } from './project-agenda'

type Translate = (key: string, fallback: string) => string

export function agendaPhaseLabel(t: Translate, value: NonNullable<ProjectAgenda['phase']>) {
  switch (value) {
    case 'draft':
      return t('agenda.draft', 'Awaiting confirmation')
    case 'working':
      return t('agenda.working', 'In progress')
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
  }
}
