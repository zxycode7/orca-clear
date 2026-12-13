import { createHash } from 'node:crypto'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../../../shared/bots/bot-group'
import { BotFailureError } from '../../../../shared/bots/bot-failure-copy'
import {
  AgendaCritiqueParamsSchema,
  BotGroupAgendaApproveParams,
  BotGroupAgendaReadGateLogParams
} from '../../../../shared/bots/project-agenda-rpc'
import { runKeyedSerializedOperation } from '../../../../shared/concurrency/keyed-serialized-operations'
import { OrcaDiagnosticError } from '../../../../shared/errors/orca-diagnostic-error'
import { readChatProject } from '../../../bots/bot-chat-project'
import { requireGroupBots } from '../../../bots/bot-group-membership'
import { runtimeBotGroups, type BotGroupRuntime } from '../../../bots/bot-group-runtime'
import { readAgendaArtifactLog } from '../../../bots/project-agenda-artifacts'
import { approveAgenda, submitAdversarialCritique } from '../../../bots/project-agenda-runtime'
import { defineMethod, type RpcContext } from '../core'

type AuthenticatedAgendaTurn = {
  groups: BotGroupRuntime
  room: BotGroup
  threadId: string | undefined
  message: BotGroupMessage
  turn: BotGroupTurn
  bots: Bot[]
}

export type AgendaRpcHelpers = {
  runWithAgendaDiagnostics: <T>(work: () => Promise<T>) => Promise<T>
  assertAgendaOwnerCaller: (context: Pick<RpcContext, 'caller'>) => void
  authenticateActiveAgendaTurn: (
    sessionId: string,
    sessionProof: string,
    context: RpcContext
  ) => AuthenticatedAgendaTurn
  deliverPostedAgendaTurns: (
    groups: BotGroupRuntime,
    groupId: string,
    posted: readonly BotGroupMessage[]
  ) => void
}

export function createExtendedBotGroupAgendaMethods(helpers: AgendaRpcHelpers) {
  return [
    defineMethod({
      name: 'bots.groups.agenda.critique',
      permission: 'workspace',
      params: AgendaCritiqueParamsSchema,
      handler: ({ sessionId, sessionProof, ...payload }, context) =>
        helpers.runWithAgendaDiagnostics(async () => {
          const auth = helpers.authenticateActiveAgendaTurn(sessionId, sessionProof, context)
          if (auth.message.agendaStep?.plan !== payload.planId) {
            throw new OrcaDiagnosticError(
              'E_AGENDA_INVALID',
              `Active adversarial review belongs to plan "${auth.message.agendaStep?.plan ?? 'none'}", not "${payload.planId}".`
            )
          }
          const result = await runKeyedSerializedOperation(
            auth.groups.queues,
            auth.room.id,
            async () =>
              submitAdversarialCritique(auth.groups, auth.room, auth.message, auth.turn, payload)
          )
          return {
            ok: true as const,
            planId: result.planId,
            reviewerId: result.reviewerId,
            lens: result.lens,
            verdict: result.verdict,
            blockingCount: result.blockingCount,
            warningCount: result.warningCount,
            nitCount: result.nitCount
          }
        })
    }),
    defineMethod({
      name: 'bots.groups.agenda.approve',
      permission: 'workspace',
      params: BotGroupAgendaApproveParams,
      handler: (params, context) =>
        helpers.runWithAgendaDiagnostics(async () => {
          helpers.assertAgendaOwnerCaller(context)
          context.runtime.bots.assertEnabled()
          const groups = runtimeBotGroups(context.runtime)
          const fingerprint = createHash('sha256')
            .update(
              JSON.stringify([
                params.groupId,
                params.threadId ?? null,
                params.planId,
                params.text,
                params.budget ?? null,
                params.gateOverrides ?? null,
                params.adversarial ?? null
              ])
            )
            .digest('hex')
          const outcome = await runKeyedSerializedOperation(
            groups.queues,
            params.groupId,
            async () => {
              const existing = groups.store.message(params.messageId)
              if (existing) {
                if (
                  existing.requestFingerprint !== undefined &&
                  existing.requestFingerprint !== fingerprint
                ) {
                  throw new BotFailureError('groupMessageIdReused')
                }
                return { receipt: existing, posted: [] as BotGroupMessage[], replayed: true }
              }
              const room = groups.store.room(params.groupId, params.threadId)
              if (room.archived) {
                throw new OrcaDiagnosticError(
                  'E_AGENDA_INVALID',
                  'Restore this archived project chat before confirming an agenda.'
                )
              }
              if (room.revision !== params.revision) {
                throw new BotFailureError('groupChangedBeforeSend')
              }
              await readChatProject(groups.runtime, room)
              const bots = requireGroupBots(
                groups,
                room.members.map((member) => member.botId)
              )
              const { receipt, posted } = await approveAgenda(
                groups,
                room,
                bots,
                params.threadId,
                params.planId,
                {
                  id: params.messageId,
                  groupId: room.id,
                  taskId: room.id,
                  ...(params.threadId ? { threadId: params.threadId } : {}),
                  text: params.text,
                  author: { kind: 'owner' },
                  turns: [],
                  createdAt: Date.now(),
                  requestFingerprint: fingerprint
                },
                {
                  budget: params.budget,
                  gateOverrides: params.gateOverrides,
                  adversarial: params.adversarial
                }
              )
              groups.posted(receipt, room.revision)
              return { receipt, posted, replayed: false }
            }
          )
          if (!outcome.replayed) {
            helpers.deliverPostedAgendaTurns(groups, params.groupId, outcome.posted)
          }
          return {
            ok: true as const,
            message: outcome.receipt,
            dispatchedCount: outcome.posted.length
          }
        })
    }),
    defineMethod({
      name: 'bots.groups.agenda.readGateLog',
      permission: 'workspace',
      params: BotGroupAgendaReadGateLogParams,
      handler: (params, context) =>
        helpers.runWithAgendaDiagnostics(async () => {
          helpers.assertAgendaOwnerCaller(context)
          context.runtime.bots.assertEnabled()
          const groups = runtimeBotGroups(context.runtime)
          const source = groups.store.message(params.planId)
          if (
            !source?.agenda ||
            source.groupId !== params.groupId ||
            source.threadId !== params.threadId
          ) {
            throw new OrcaDiagnosticError(
              'E_AGENDA_INVALID',
              `Agenda "${params.planId}" was not found in this room.`
            )
          }
          const referenced = source.agenda.items.some((item) =>
            item.gateReceipts?.some((receipt) => receipt.logArtifactPath === params.logArtifactPath)
          )
          if (!referenced) {
            throw new OrcaDiagnosticError(
              'E_WORKSPACE_BOUNDARY',
              'Requested log path is not associated with any verification gate receipt in this agenda.'
            )
          }
          const content = await readAgendaArtifactLog(params.logArtifactPath)
          return {
            ok: true as const,
            logArtifactPath: params.logArtifactPath,
            content
          }
        })
    })
  ]
}
