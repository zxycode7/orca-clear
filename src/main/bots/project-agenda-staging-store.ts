import type { ProjectAgenda } from '../../shared/bots/project-agenda'
import type { BotGroupRuntime } from './bot-group-runtime'
import type {
  ValidatedStructuredReport,
  ValidatedStructuredReview
} from './project-agenda-protocol'

export type StagedAgendaAction =
  | { kind: 'propose'; plan: ProjectAgenda }
  | { kind: 'report'; planId: string; report: ValidatedStructuredReport }
  | {
      kind: 'review'
      planId: string
      review: Omit<ValidatedStructuredReview, 'repairs'> & { repairs: [number, string][] }
    }

const initializedDbs = new WeakSet<object>()

function ensureStagedActionsTable(groups: BotGroupRuntime): void {
  const db = groups.runtime.getOrchestrationDb().db
  if (initializedDbs.has(db)) {
    return
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_agenda_staged_actions (
      operation_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `)
  initializedDbs.add(db)
}

export function stageAgendaAction(
  groups: BotGroupRuntime,
  operationId: string,
  groupId: string,
  action: StagedAgendaAction,
  now = Date.now()
): void {
  ensureStagedActionsTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  db.prepare(
    `INSERT OR REPLACE INTO project_agenda_staged_actions(operation_id, group_id, kind, payload_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(operationId, groupId, action.kind, JSON.stringify(action), now)
}

export function readStagedAgendaAction(
  groups: BotGroupRuntime,
  operationId: string
): StagedAgendaAction | null {
  ensureStagedActionsTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  const row = db
    .prepare('SELECT payload_json FROM project_agenda_staged_actions WHERE operation_id = ?')
    .get(operationId)
  if (!row || typeof row.payload_json !== 'string') {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored exclusively by stageAgendaAction.
  return JSON.parse(row.payload_json) as StagedAgendaAction
}

export function consumeStagedAgendaAction(groups: BotGroupRuntime, operationId: string): void {
  ensureStagedActionsTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  db.prepare('DELETE FROM project_agenda_staged_actions WHERE operation_id = ?').run(operationId)
}

export function serializeStructuredReview(
  review: ValidatedStructuredReview
): Extract<StagedAgendaAction, { kind: 'review' }>['review'] {
  return {
    verdict: review.verdict,
    summary: review.summary,
    repairs: [...review.repairs.entries()],
    rawRepairs: review.rawRepairs,
    optionalPolish: review.optionalPolish
  }
}

export function deserializeStructuredReview(
  stored: Extract<StagedAgendaAction, { kind: 'review' }>['review']
): ValidatedStructuredReview {
  return {
    verdict: stored.verdict,
    summary: stored.summary,
    repairs: new Map(stored.repairs),
    rawRepairs: stored.rawRepairs,
    optionalPolish: stored.optionalPolish
  }
}
