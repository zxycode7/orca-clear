import type { BotGroupMessage } from '../../shared/bots/bot-group'
import type {
  AdversarialLens,
  AdversarialReviewer,
  AdversarialVerdict,
  ProjectAgenda,
  ProjectAgendaAdversarial,
  ReviewFinding
} from '../../shared/bots/project-agenda'
import type { BotGroupRuntime } from './bot-group-runtime'

export type StagedAdversarialCritique = {
  planId: string
  reviewerId: string
  lens: AdversarialLens
  verdict: AdversarialVerdict
  summary?: string
  findings: ReviewFinding[]
}

const initializedCritiqueDbs = new WeakSet<object>()

function ensureStagedCritiquesTable(groups: BotGroupRuntime): void {
  const db = groups.runtime.getOrchestrationDb().db
  if (initializedCritiqueDbs.has(db)) {
    return
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_agenda_staged_critiques (
      operation_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      created_at INTEGER NOT NULL
    )
  `)
  initializedCritiqueDbs.add(db)
}

export function stageAdversarialCritique(
  groups: BotGroupRuntime,
  operationId: string,
  groupId: string,
  critique: StagedAdversarialCritique,
  now = Date.now()
): void {
  ensureStagedCritiquesTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  db.prepare(
    `INSERT OR REPLACE INTO project_agenda_staged_critiques(operation_id, group_id, payload_json, created_at)
     VALUES (?, ?, ?, ?)`
  ).run(operationId, groupId, JSON.stringify(critique), now)
}

export function readStagedAdversarialCritique(
  groups: BotGroupRuntime,
  operationId: string
): StagedAdversarialCritique | null {
  ensureStagedCritiquesTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  const row = db
    .prepare('SELECT payload_json FROM project_agenda_staged_critiques WHERE operation_id = ?')
    .get(operationId)
  if (!row || typeof row.payload_json !== 'string') {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stored exclusively by stageAdversarialCritique.
  return JSON.parse(row.payload_json) as StagedAdversarialCritique
}

export function consumeStagedAdversarialCritique(
  groups: BotGroupRuntime,
  operationId: string
): void {
  ensureStagedCritiquesTable(groups)
  const db = groups.runtime.getOrchestrationDb().db
  db.prepare('DELETE FROM project_agenda_staged_critiques WHERE operation_id = ?').run(operationId)
}

export function buildLeadAdversarialSummary(adversarial: ProjectAgendaAdversarial) {
  const allReviewersFailed =
    adversarial.reviewers.length > 0 && adversarial.reviewers.every((reviewer) => reviewer.failed)
  const blockingFindings = adversarial.findings
    .filter((finding) => finding.severity === 'blocking')
    .map((finding) => ({
      id: finding.id,
      reviewerId: finding.reviewerId,
      lens: finding.lens,
      ...(finding.itemNumber !== undefined ? { itemNumber: finding.itemNumber } : {}),
      ...(finding.filePath ? { filePath: finding.filePath } : {}),
      ...(finding.lineStart !== undefined ? { lineStart: finding.lineStart } : {}),
      ...(finding.lineEnd !== undefined ? { lineEnd: finding.lineEnd } : {}),
      evidence: finding.evidence,
      ...(finding.requiredFix ? { requiredFix: finding.requiredFix } : {})
    }))
  const warningCount = adversarial.findings.filter((f) => f.severity === 'warning').length
  const nitCount = adversarial.findings.filter((f) => f.severity === 'nit').length
  return {
    passIndex: adversarial.passIndex,
    allReviewersFailed,
    verdicts: adversarial.reviewers.map((reviewer) => ({
      reviewerId: reviewer.reviewerId,
      reviewer: reviewer.member.name,
      lens: reviewer.lens,
      agent: reviewer.agent,
      ...(reviewer.model ? { model: reviewer.model } : {}),
      heterogeneous: reviewer.heterogeneous,
      verdict: reviewer.verdict ?? 'abstain',
      failed: Boolean(reviewer.failed),
      ...(reviewer.note ? { note: reviewer.note } : {})
    })),
    blockingFindings,
    optionalPolishCounts: { warning: warningCount, nit: nitCount },
    guidance: allReviewersFailed
      ? 'All adversarial reviewers failed or abstained; do not represent adversarial verification as passed. Include this fact in your review or request human decision.'
      : blockingFindings.length > 0
        ? 'Only blockingFindings may drive targeted repair; warning and nit items are folded as optional improvements.'
        : 'Zero blocking findings reported; warning and nit items are optional improvements and must not trigger automatic repair.'
  }
}

export function latestDeliveryCommit(
  source: BotGroupMessage,
  plan: ProjectAgenda
): string | undefined {
  for (let i = plan.items.length - 1; i >= 0; i--) {
    const commitRef = plan.items[i].artifactRefs?.find((ref) => ref.kind === 'commit')
    if (commitRef?.ref) {
      return commitRef.ref
    }
  }
  return source.deliveryCommit
}

export function buildReviewerPacket(
  source: BotGroupMessage,
  plan: ProjectAgenda,
  reviewer: AdversarialReviewer,
  passIndex: number
): string {
  return JSON.stringify({
    goal: source.text,
    title: plan.title,
    ...(plan.summary ? { summary: plan.summary } : {}),
    reviewerId: reviewer.reviewerId,
    lens: reviewer.lens,
    passIndex,
    items: plan.items.map((entry, index) => ({
      number: index + 1,
      id: entry.id,
      task: entry.task,
      acceptance: entry.accept,
      by: entry.owner.name,
      outcome: (entry.structuredSummary ?? entry.evidence)?.slice(
        0,
        Math.floor(10_000 / Math.max(1, plan.items.length))
      ),
      ...(entry.artifactRefs?.length ? { artifacts: entry.artifactRefs } : {}),
      ...(entry.gateState ? { gateState: entry.gateState } : {}),
      ...(entry.gateReceipts?.length
        ? {
            gateReceipts: entry.gateReceipts.slice(-4).map((receipt) => ({
              gateId: receipt.gateId,
              attempt: receipt.attempt,
              status: receipt.status,
              exitCode: receipt.exitCode,
              summary: receipt.summary,
              logArtifactPath: receipt.logArtifactPath
            }))
          }
        : {})
    }))
  })
}
