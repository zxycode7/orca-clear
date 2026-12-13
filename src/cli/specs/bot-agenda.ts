import type { CommandSpec } from '../discovery/command-spec'
import { CLI_GLOBAL_FLAGS as GLOBAL_FLAGS } from '../../shared/cli/cli-argument-boundary'

export const BOT_AGENDA_COMMAND_SPECS: CommandSpec[] = [
  {
    path: ['bot', 'agenda', 'propose'],
    summary: 'Submit a structured ClearGraph agenda draft with tasks, dependencies, and gates',
    usage: 'orca bot agenda propose (--file <plan.json> | --stdin) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'file', 'stdin'],
    booleanFlags: ['stdin'],
    notes: [
      'Run from an active project chat lead turn. The host validates DAG acyclicity, member eligibility, and gate schemas.'
    ]
  },
  {
    path: ['bot', 'agenda', 'report'],
    summary: 'Submit a structured item completion report with summary and artifact references',
    usage:
      'orca bot agenda report --item <number|id> --status ok|blocked|failed --summary <text> [--artifact <kind:ref>]... [--plan <id>] [--file <report.json> | --stdin] [--json]',
    allowedFlags: [
      ...GLOBAL_FLAGS,
      'plan',
      'item',
      'status',
      'summary',
      'artifact',
      'file',
      'stdin'
    ],
    booleanFlags: ['stdin'],
    repeatableFlags: ['artifact'],
    notes: [
      'Run from the assigned item owner turn. Frozen verification gates execute automatically after reporting.'
    ]
  },
  {
    path: ['bot', 'agenda', 'amend'],
    summary: 'Propose a controlled mid-flight DAG amendment for a running agenda',
    usage: 'orca bot agenda amend --plan <id> (--file <amend.json> | --stdin) [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'plan', 'file', 'stdin'],
    booleanFlags: ['stdin'],
    notes: [
      'Completed and in-flight nodes are immutable. Adding writable work, gates, or higher budget requires owner approval.'
    ]
  },
  {
    path: ['bot', 'agenda', 'review'],
    summary: 'Submit a structured lead review verdict for a project agenda',
    usage:
      'orca bot agenda review --plan <id> --verdict deliver|repair|decision [--summary <text>] [--file <review.json> | --stdin] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'plan', 'verdict', 'summary', 'file', 'stdin'],
    booleanFlags: ['stdin'],
    notes: [
      'Run from the agenda lead review turn. Use --file or --stdin to attach targeted repair defects.'
    ]
  },
  {
    path: ['bot', 'agenda', 'critique'],
    summary: 'Submit a structured read-only adversarial review critique with graded findings',
    usage:
      'orca bot agenda critique --plan <id> [--reviewer <id>] [--verdict approve|request-changes|abstain] [--summary <text>] [--file <critique.json> | --stdin] [--json]',
    allowedFlags: [...GLOBAL_FLAGS, 'plan', 'reviewer', 'verdict', 'summary', 'file', 'stdin'],
    booleanFlags: ['stdin'],
    notes: [
      'Run from an active read-only adversarial reviewer turn. Blocking findings require >=10 chars of concrete evidence.'
    ]
  }
]
