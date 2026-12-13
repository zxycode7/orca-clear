import { basename } from 'node:path'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { EvidenceBundle } from '../../shared/bots/evidence-bundle'
import {
  countNeedsYouItemsByKind,
  type NeedsYouFeedResponse,
  type NeedsYouHostStatus,
  type NeedsYouListParams
} from '../../shared/bots/needs-you-feed'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { openProjectTaskRuns } from '../runtime/orchestration/db/bot-groups/project-task-run-ledger'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './bot-group-runtime'
import { listEvidenceBundles } from './project-evidence-assembler'
import {
  collectProjectNeedsYouItems,
  filterNeedsYouItems,
  type ProjectNeedsYouAgendaInput,
  type ProjectNeedsYouEvidenceInput,
  type ProjectNeedsYouPromptInput
} from './project-needs-you-feed'
import { roomAgendas } from './room-agendas'

export type CollectHostNeedsYouOptions = {
  hostId?: string
  hostLabel?: string
  userDataDir?: string
  filter?: NeedsYouListParams
  acceptedBundleIds?: ReadonlySet<string>
  isBundleSettled?: (groupId: string, bundle: EvidenceBundle) => boolean | Promise<boolean>
  listGroupBundles?: (
    groupId: string,
    options?: { userDataDir?: string }
  ) => Promise<EvidenceBundle[]>
  readSessionPrompts?: (sessionId: string) => Promise<readonly AgentJournalRenderItem[]>
  now?: number
}

function normalizeTimestamp(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0
  }
  return Math.floor(value)
}

function projectPromptFromJournalItem(
  item: AgentJournalRenderItem,
  context: {
    sessionId: string
    groupId: string
    threadId?: string
    sourceMessageId: string
    actorName?: string
    fallbackCreatedAt: number
  }
): ProjectNeedsYouPromptInput | null {
  if (item.body.kind === 'approval') {
    const title =
      item.body.displayName || item.body.title || item.body.toolName || 'Tool approval required'
    const summary = item.body.decisionReason || item.body.description || item.body.detail || title
    return {
      itemId: item.itemId,
      kind: 'approval',
      resolutionState: item.body.resolution.state,
      sessionId: context.sessionId,
      groupId: context.groupId,
      ...(context.threadId ? { threadId: context.threadId } : {}),
      sourceMessageId: context.sourceMessageId,
      ...(context.actorName ? { actorName: context.actorName } : {}),
      title,
      summary,
      createdAt: item.observedAt ?? context.fallbackCreatedAt,
      actionable: true
    }
  }
  if (item.body.kind === 'question') {
    const first = item.body.questions?.[0]
    const title = first?.header || 'Clarification needed'
    const summary = first?.question || item.body.question || title
    return {
      itemId: item.itemId,
      kind: 'question',
      resolutionState: item.body.resolution.state,
      sessionId: context.sessionId,
      groupId: context.groupId,
      ...(context.threadId ? { threadId: context.threadId } : {}),
      sourceMessageId: context.sourceMessageId,
      ...(context.actorName ? { actorName: context.actorName } : {}),
      title,
      summary,
      createdAt: item.observedAt ?? context.fallbackCreatedAt,
      actionable: true
    }
  }
  return null
}

async function defaultReadSessionPrompts(
  sessionId: string
): Promise<readonly AgentJournalRenderItem[]> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return []
  }
  const work = (await host.currentWork(sessionId)) ?? host.publishedWork(sessionId)
  return work?.actionablePrompts() ?? []
}

function buildProjectNameMap(runtime: OrcaRuntimeService): Map<string, string> {
  const map = new Map<string, string>()
  try {
    for (const repo of runtime.listRepos()) {
      const label = repo.displayName?.trim() || basename(repo.path) || repo.id
      map.set(repo.id, label)
    }
  } catch (error) {
    console.warn('[needs-you-feed] could not read repository catalog', error)
  }
  return map
}

/**
 * Host-backed aggregator projecting active Needs You items from all non-archived
 * project rooms on this host.
 */
export async function collectHostProjectNeedsYouFeed(
  runtime: OrcaRuntimeService,
  options: CollectHostNeedsYouOptions = {}
): Promise<NeedsYouFeedResponse> {
  const now = normalizeTimestamp(options.now ?? Date.now())
  const hostId = options.hostId?.trim() || LOCAL_EXECUTION_HOST_ID
  const groupsRuntime = runtimeBotGroups(runtime)
  const projectGroups = groupsRuntime.store
    .list()
    .filter((group) => group.archived !== true && Boolean(group.projectId?.trim()))
  const projects = buildProjectNameMap(runtime)
  const readPrompts = options.readSessionPrompts ?? defaultReadSessionPrompts
  const listBundles = options.listGroupBundles ?? listEvidenceBundles

  const agendas: ProjectNeedsYouAgendaInput[] = []
  const prompts: ProjectNeedsYouPromptInput[] = []
  const evidenceBundles: ProjectNeedsYouEvidenceInput[] = []
  const orchestrationDb = runtime.getOrchestrationDb()

  await Promise.all(
    projectGroups.map(async (group) => {
      const threadIds: (string | undefined)[] = [
        undefined,
        ...(group.threads ?? []).map((thread) => thread.id)
      ]

      for (const threadId of threadIds) {
        for (const entry of roomAgendas(groupsRuntime, group.id, threadId)) {
          const message = groupsRuntime.store.message(entry.id)
          agendas.push({
            planId: entry.id,
            groupId: group.id,
            ...(threadId ? { threadId } : {}),
            sourceMessageId: entry.id,
            createdAt: message?.createdAt ?? entry.agenda.startedAt ?? now,
            agenda: entry.agenda
          })
        }
      }

      const runs = openProjectTaskRuns(orchestrationDb, group.id)
      await Promise.all(
        runs.map(async (run) => {
          const post = groupsRuntime.store.operationMessage(run.operationId)
          if (!post || post.groupId !== group.id) {
            return
          }
          const turn = post.turns.find(
            (candidate) =>
              candidate.operationId === run.operationId &&
              candidate.sessionId === run.sessionId &&
              !candidate.revoked
          )
          if (!turn) {
            return
          }
          try {
            const actionable = await readPrompts(run.sessionId)
            for (const item of actionable) {
              const projected = projectPromptFromJournalItem(item, {
                sessionId: run.sessionId,
                groupId: group.id,
                threadId: post.threadId,
                sourceMessageId: post.id,
                actorName: turn.botName,
                fallbackCreatedAt: post.createdAt
              })
              if (projected) {
                prompts.push(projected)
              }
            }
          } catch (error) {
            console.warn('[needs-you-feed] could not inspect live session prompts', {
              groupId: group.id,
              sessionId: run.sessionId,
              error
            })
          }
        })
      )

      try {
        const bundles = await listBundles(group.id, { userDataDir: options.userDataDir })
        for (const bundle of bundles) {
          const acceptedBySet = options.acceptedBundleIds?.has(bundle.bundleId) === true
          const acceptedByBaseCommit =
            group.taskWorkspace?.kind === 'git' &&
            Boolean(bundle.commitSha) &&
            group.taskWorkspace.baseCommit === bundle.commitSha
          const settledByHook = options.isBundleSettled
            ? await options.isBundleSettled(group.id, bundle)
            : false
          const sourceMessage = bundle.sourceMessageId
            ? groupsRuntime.store.message(bundle.sourceMessageId)
            : null
          evidenceBundles.push({
            bundle,
            groupId: group.id,
            ...(sourceMessage?.threadId ? { threadId: sourceMessage.threadId } : {}),
            ...(bundle.sourceMessageId ? { sourceMessageId: bundle.sourceMessageId } : {}),
            accepted: acceptedBySet || acceptedByBaseCommit || settledByHook
          })
        }
      } catch (error) {
        console.warn('[needs-you-feed] could not list evidence bundles', {
          groupId: group.id,
          error
        })
      }
    })
  )

  const projected = collectProjectNeedsYouItems({
    hostId,
    groups: projectGroups,
    projects,
    prompts,
    agendas,
    evidenceBundles
  })
  const items = filterNeedsYouItems(projected, options.filter)
  const hostStatus: NeedsYouHostStatus = {
    hostId,
    ...(options.hostLabel?.trim() ? { hostLabel: options.hostLabel.trim() } : {}),
    state: 'online',
    readOnly: false,
    syncedAt: now
  }

  return {
    items,
    totalCount: items.length,
    countsByKind: countNeedsYouItemsByKind(items),
    hosts: [hostStatus],
    generatedAt: now
  }
}
