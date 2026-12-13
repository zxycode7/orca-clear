import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { activeItemGates, type ProjectAgenda } from '../../shared/bots/project-agenda'
import { buildLeadAdversarialSummary } from './project-agenda-adversarial-staging'

export function formatAgendaStepText(
  source: BotGroupMessage,
  plan: ProjectAgenda,
  itemIndex?: number
): string {
  const assignment = itemIndex === undefined ? undefined : plan.items[itemIndex]
  if (assignment) {
    return [
      plan.title,
      plan.summary,
      assignment.task,
      ...(assignment.after ?? []).map((number) => {
        const parent = plan.items[number - 1]
        const summaryText = parent.structuredSummary ?? parent.evidence
        return JSON.stringify({
          prerequisite: number,
          receipt: parent.receipt,
          result: summaryText?.slice(0, Math.floor(6000 / (assignment.after?.length || 1))),
          ...(parent.artifactRefs?.length ? { artifacts: parent.artifactRefs } : {}),
          ...(parent.gateState ? { gateState: parent.gateState } : {})
        })
      }),
      `Acceptance: ${assignment.accept}`,
      ...(activeItemGates(assignment).length > 0
        ? [
            `Frozen gates: ${JSON.stringify(
              activeItemGates(assignment).map((gate) => ({
                id: gate.id,
                kind: gate.kind,
                label: gate.label,
                required: gate.required
              }))
            )}`
          ]
        : []),
      assignment.blocker && `Fix this observed failure:\n${assignment.blocker}`
    ]
      .filter(Boolean)
      .join('\n')
  }

  return JSON.stringify({
    goal: source.text,
    title: plan.title,
    items: plan.items.map((entry, index) => ({
      number: index + 1,
      id: entry.id,
      task: entry.task,
      acceptance: entry.accept,
      by: entry.owner.name,
      receipt: entry.receipt ?? entry.dispatch,
      outcome: (entry.structuredSummary ?? entry.evidence)?.slice(
        0,
        Math.floor(12000 / plan.items.length)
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
        : {}),
      prerequisites: entry.after,
      failed: entry.failed,
      blocker: entry.blocker
    })),
    ...(plan.adversarial?.enabled && plan.adversarial.passIndex > 0
      ? { adversarialReview: buildLeadAdversarialSummary(plan.adversarial) }
      : {})
  })
}
