import { projectChatRunOperation } from '../../../../shared/bots/project-chat-session-id'
import {
  BotGroupAgendaAmendParams,
  BotGroupAgendaApproveAmendmentParams,
  BotGroupAgendaProposeParams,
  BotGroupAgendaRejectAmendmentParams,
  BotGroupAgendaReportParams,
  BotGroupAgendaReviewParams
} from '../../../../shared/bots/project-agenda-rpc'
import { runKeyedSerializedOperation } from '../../../../shared/concurrency/keyed-serialized-operations'
import { OrcaDiagnosticError } from '../../../../shared/errors/orca-diagnostic-error'
import { deliverTurn } from '../../../bots/bot-group-delivery'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import {
  approveAgendaAmendment,
  proposeAgendaAmendment,
  rejectAgendaAmendment,
  submitStructuredAgendaProposal,
  submitStructuredAgendaReport,
  submitStructuredAgendaReview
} from '../../../bots/project-agenda-runtime'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { admitsProjectChatHistory } from '../../agent-session/environment/project-chat-history-proof'
import { OrchestrationError } from '../../orchestration/orchestration-error'
import { defineMethod, type RpcContext } from '../core'
import { createExtendedBotGroupAgendaMethods } from './bot-group-agenda-extended'

function runWithAgendaDiagnostics<T>(work: () => Promise<T>): Promise<T> {
  return work().catch((error: unknown) => {
    if (error instanceof OrcaDiagnosticError) {
      throw new OrchestrationError('invalid_argument', error.message, {
        diagnostic: error.toPayload()
      })
    }
    throw error
  })
}

function assertAgendaOwnerCaller(context: Pick<RpcContext, 'caller'>): void {
  if (
    context.caller?.kind === 'desktop' ||
    (context.caller?.kind === 'paired-device' && !context.caller.agent)
  ) {
    return
  }
  throw new OrcaDiagnosticError(
    'E_AGENDA_INVALID',
    'Approve or reject agenda amendments as the human owner of this project room.'
  )
}

function authenticateActiveAgendaTurn(
  sessionId: string,
  sessionProof: string,
  context: RpcContext
) {
  const { caller, runtime } = context
  runtime.bots.assertEnabled()
  if (caller?.kind !== 'local-cli' || context.pairedDeviceId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Run `orca bot agenda` from an active local project chat member turn.'
    )
  }
  const record = getStructuredAgentSessionHost()?.deps.store.getRecord(sessionId)
  if (
    !record ||
    !admitsProjectChatHistory(record.lease, sessionProof, (id, token) =>
      runtime.signProjectChatHistory(id, token)
    )
  ) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'This project chat run is no longer active.')
  }
  const groups = runtimeBotGroups(runtime)
  const membership = groups.store.memberOf(sessionId)
  if (!membership?.group.projectId) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Project chat membership required.')
  }
  const operationId = projectChatRunOperation(sessionId)
  const message = operationId ? groups.store.operationMessage(operationId) : null
  const turn = message?.turns.find(
    (candidate) => candidate.operationId === operationId && candidate.sessionId === sessionId
  )
  if (!operationId || !message || !turn || !turn.memberSessionId) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'No active project chat operation found for this session.'
    )
  }
  return {
    groups,
    room: groups.store.room(membership.group.id, membership.threadId),
    threadId: membership.threadId,
    message,
    turn,
    bots: runtime.bots.list()
  }
}

function deliverPostedAgendaTurns(
  groups: ReturnType<typeof runtimeBotGroups>,
  groupId: string,
  posted: readonly Parameters<typeof deliverTurn>[1][]
): void {
  if (posted.length === 0) {
    groups.changed(groupId)
    return
  }
  const revision = groups.store.get(groupId).revision
  for (const post of posted) {
    groups.posted(post, revision)
    for (const nextTurn of post.turns) {
      void deliverTurn(groups, post, nextTurn)
    }
  }
  groups.changed(groupId, true)
}

export const BOT_GROUP_AGENDA_METHODS = [
  defineMethod({
    name: 'bots.groups.agenda.propose',
    permission: 'workspace',
    params: BotGroupAgendaProposeParams,
    handler: ({ sessionId, sessionProof, ...payload }, context) =>
      runWithAgendaDiagnostics(async () => {
        const auth = authenticateActiveAgendaTurn(sessionId, sessionProof, context)
        const plan = await runKeyedSerializedOperation(auth.groups.queues, auth.room.id, async () =>
          submitStructuredAgendaProposal(
            auth.groups,
            auth.room,
            auth.bots,
            auth.message,
            auth.turn,
            payload
          )
        )
        return {
          ok: true as const,
          planId: auth.message.id,
          title: plan.title,
          itemCount: plan.items.length,
          gateCount: plan.items.reduce((sum, item) => sum + (item.gates?.length ?? 0), 0),
          protocolVersion: 2 as const
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.agenda.report',
    permission: 'workspace',
    params: BotGroupAgendaReportParams,
    handler: ({ sessionId, sessionProof, ...payload }, context) =>
      runWithAgendaDiagnostics(async () => {
        const auth = authenticateActiveAgendaTurn(sessionId, sessionProof, context)
        if (payload.planId && auth.message.agendaStep?.plan !== payload.planId) {
          throw new OrcaDiagnosticError(
            'E_AGENDA_INVALID',
            `Active turn belongs to plan "${auth.message.agendaStep?.plan ?? 'none'}", not "${payload.planId}".`
          )
        }
        const report = await runKeyedSerializedOperation(
          auth.groups.queues,
          auth.room.id,
          async () =>
            submitStructuredAgendaReport(auth.groups, auth.room, auth.message, auth.turn, payload)
        )
        return {
          ok: true as const,
          planId: auth.message.agendaStep!.plan,
          itemNumber: report.itemNumber,
          itemId: report.itemId,
          status: report.status,
          artifactCount: report.artifacts.length
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.agenda.amend',
    permission: 'workspace',
    params: BotGroupAgendaAmendParams,
    handler: ({ sessionId, sessionProof, ...payload }, context) =>
      runWithAgendaDiagnostics(async () => {
        const auth = authenticateActiveAgendaTurn(sessionId, sessionProof, context)
        const outcome = await runKeyedSerializedOperation(
          auth.groups.queues,
          auth.room.id,
          async () =>
            proposeAgendaAmendment(
              auth.groups,
              auth.room,
              auth.bots,
              auth.threadId,
              payload.planId,
              { botId: auth.turn.botId, memberSessionId: auth.turn.memberSessionId! },
              payload
            )
        )
        deliverPostedAgendaTurns(auth.groups, auth.room.id, outcome.posted)
        return {
          ok: true as const,
          planId: payload.planId,
          amendmentId: outcome.amendment.id,
          applied: outcome.applied,
          requiresApproval: outcome.amendment.requiresApproval,
          addedCount: outcome.amendment.addItems.length,
          updatedCount: outcome.amendment.updateItems.length
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.agenda.review',
    permission: 'workspace',
    params: BotGroupAgendaReviewParams,
    handler: ({ sessionId, sessionProof, ...payload }, context) =>
      runWithAgendaDiagnostics(async () => {
        const auth = authenticateActiveAgendaTurn(sessionId, sessionProof, context)
        if (auth.message.agendaStep?.plan !== payload.planId) {
          throw new OrcaDiagnosticError(
            'E_AGENDA_INVALID',
            `Active review turn belongs to plan "${auth.message.agendaStep?.plan ?? 'none'}", not "${payload.planId}".`
          )
        }
        const review = await runKeyedSerializedOperation(
          auth.groups.queues,
          auth.room.id,
          async () =>
            submitStructuredAgendaReview(auth.groups, auth.room, auth.message, auth.turn, payload)
        )
        return {
          ok: true as const,
          planId: payload.planId,
          verdict: review.verdict,
          repairCount: review.repairs.size
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.agenda.approveAmendment',
    permission: 'workspace',
    params: BotGroupAgendaApproveAmendmentParams,
    handler: (params, context) =>
      runWithAgendaDiagnostics(async () => {
        assertAgendaOwnerCaller(context)
        context.runtime.bots.assertEnabled()
        const groups = runtimeBotGroups(context.runtime)
        const outcome = await runKeyedSerializedOperation(groups.queues, params.groupId, async () =>
          approveAgendaAmendment(
            groups,
            groups.store.room(params.groupId, params.threadId),
            context.runtime.bots.list(),
            params.threadId,
            params.planId,
            params.amendmentId
          )
        )
        deliverPostedAgendaTurns(groups, params.groupId, outcome.posted)
        return {
          ok: true as const,
          planId: params.planId,
          agenda: outcome.agenda,
          dispatchedCount: outcome.posted.length
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.agenda.rejectAmendment',
    permission: 'workspace',
    params: BotGroupAgendaRejectAmendmentParams,
    handler: (params, context) =>
      runWithAgendaDiagnostics(async () => {
        assertAgendaOwnerCaller(context)
        context.runtime.bots.assertEnabled()
        const groups = runtimeBotGroups(context.runtime)
        const outcome = await runKeyedSerializedOperation(groups.queues, params.groupId, async () =>
          rejectAgendaAmendment(
            groups,
            groups.store.room(params.groupId, params.threadId),
            context.runtime.bots.list(),
            params.threadId,
            params.planId,
            params.amendmentId
          )
        )
        deliverPostedAgendaTurns(groups, params.groupId, outcome.posted)
        return {
          ok: true as const,
          planId: params.planId,
          agenda: outcome.agenda,
          dispatchedCount: outcome.posted.length
        }
      })
  }),
  ...createExtendedBotGroupAgendaMethods({
    runWithAgendaDiagnostics,
    assertAgendaOwnerCaller,
    authenticateActiveAgendaTurn,
    deliverPostedAgendaTurns
  })
]
