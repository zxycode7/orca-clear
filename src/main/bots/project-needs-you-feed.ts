import type { BotGroup, BotGroupMessage } from '../../shared/bots/bot-group'
import type { EvidenceBundle } from '../../shared/bots/evidence-bundle'
import {
  buildNeedsYouItemId,
  needsYouPriorityForKind,
  sortNeedsYouItems,
  type NeedsYouItem,
  type NeedsYouKind,
  type NeedsYouListParams
} from '../../shared/bots/needs-you-feed'
import type { ProjectAgenda } from '../../shared/bots/project-agenda'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  hasPendingApprovalAmendment,
  NEEDS_YOU_MAX_SUMMARY_CHARS,
  NEEDS_YOU_MAX_TITLE_CHARS,
  sanitizeNeedsYouLine,
  selectActiveEvidenceBundles,
  summarizeAgendaDecision,
  summarizeAgendaDraft,
  summarizeEvidenceBundle
} from './project-needs-you-summaries'

export {
  collectHostProjectNeedsYouFeed,
  type CollectHostNeedsYouOptions
} from './project-needs-you-host-collector'
export {
  mergeMultiHostNeedsYouFeeds,
  type MergeMultiHostNeedsYouOptions,
  type MultiHostNeedsYouFeedInput
} from './project-needs-you-merge'

export type ProjectNeedsYouGroupInput = Pick<BotGroup, 'id' | 'name' | 'projectId' | 'archived'> & {
  threads?: readonly { id: string; title?: string }[]
}

export type ProjectNeedsYouPromptInput = {
  itemId: string
  kind: 'approval' | 'question'
  resolutionState: 'pending' | 'resolved' | 'cancelled'
  sessionId: string
  groupId: string
  threadId?: string
  sourceMessageId: string
  actorName?: string
  title: string
  summary?: string
  createdAt: number
  /** False once the owning turn or agent has ended and can no longer receive an answer. */
  actionable?: boolean
}

export type ProjectNeedsYouAgendaInput = {
  planId: string
  groupId: string
  threadId?: string
  sourceMessageId: string
  createdAt: number
  agenda: ProjectAgenda
}

export type ProjectNeedsYouEvidenceInput = {
  bundle: EvidenceBundle
  groupId: string
  threadId?: string
  sourceMessageId?: string
  actorName?: string
  accepted?: boolean
  dismissed?: boolean
}

export type ProjectNeedsYouMessageInput = Pick<
  BotGroupMessage,
  'id' | 'groupId' | 'threadId' | 'text' | 'createdAt' | 'agenda'
> & {
  unread?: boolean
}

export type ProjectNeedsYouProjectionInput = {
  hostId?: string
  groups: readonly ProjectNeedsYouGroupInput[]
  projects?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
  prompts?: readonly ProjectNeedsYouPromptInput[]
  agendas?: readonly ProjectNeedsYouAgendaInput[]
  evidenceBundles?: readonly ProjectNeedsYouEvidenceInput[]
  /** Optional raw room messages; ordinary unread chat messages are strictly ignored. */
  messages?: readonly ProjectNeedsYouMessageInput[]
}

type EligibleGroup = ProjectNeedsYouGroupInput & { projectId: string }

function normalizeTimestamp(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

function lookupProjectName(
  projectId: string,
  projects?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
): string {
  const raw = !projects
    ? undefined
    : projects instanceof Map
      ? projects.get(projectId)
      : projects[projectId]
  return sanitizeNeedsYouLine(raw, projectId, 200)
}

/**
 * Pure deterministic projector emitting ONLY the 4 high-value human-intervention kinds
 * from active project rooms. Strictly excludes archived rooms, non-project chats,
 * ordinary unread messages, and already-resolved/settled items.
 */
export function collectProjectNeedsYouItems(input: ProjectNeedsYouProjectionInput): NeedsYouItem[] {
  const hostId = input.hostId?.trim() || LOCAL_EXECUTION_HOST_ID
  const eligibleGroups = new Map<string, EligibleGroup>()
  for (const group of input.groups) {
    if (group.archived !== true && group.projectId?.trim()) {
      eligibleGroups.set(group.id, { ...group, projectId: group.projectId.trim() })
    }
  }

  const byId = new Map<string, NeedsYouItem>()
  const admit = (
    group: EligibleGroup,
    threadId: string | undefined,
    kind: NeedsYouKind,
    sourceId: string,
    fields: Omit<
      NeedsYouItem,
      | 'id'
      | 'hostId'
      | 'projectId'
      | 'projectName'
      | 'groupId'
      | 'groupName'
      | 'threadId'
      | 'kind'
      | 'priority'
    >
  ): void => {
    const id = buildNeedsYouItemId({ hostId, groupId: group.id, kind, sourceId })
    if (byId.has(id)) {
      return
    }
    byId.set(id, {
      id,
      hostId,
      projectId: group.projectId,
      projectName: lookupProjectName(group.projectId, input.projects),
      groupId: group.id,
      groupName: sanitizeNeedsYouLine(group.name, group.id, 200),
      ...(threadId ? { threadId } : {}),
      kind,
      priority: needsYouPriorityForKind(kind),
      ...fields
    })
  }

  for (const prompt of input.prompts ?? []) {
    const group =
      prompt.resolutionState === 'pending' && prompt.actionable !== false
        ? eligibleGroups.get(prompt.groupId)
        : undefined
    if (!group) {
      continue
    }
    const title = sanitizeNeedsYouLine(
      prompt.title,
      prompt.kind === 'approval' ? 'Approval required' : 'Clarification needed',
      NEEDS_YOU_MAX_TITLE_CHARS
    )
    admit(group, prompt.threadId, 'clarification-or-approval', prompt.itemId, {
      title,
      summary: sanitizeNeedsYouLine(prompt.summary, title, NEEDS_YOU_MAX_SUMMARY_CHARS),
      ...(prompt.actorName?.trim()
        ? { actorName: sanitizeNeedsYouLine(prompt.actorName, '', 160) }
        : {}),
      sourceMessageId: prompt.sourceMessageId,
      sessionId: prompt.sessionId,
      promptItemId: prompt.itemId,
      promptKind: prompt.kind,
      createdAt: normalizeTimestamp(prompt.createdAt)
    })
  }

  const combinedAgendas: ProjectNeedsYouAgendaInput[] = [
    ...(input.agendas ?? []),
    ...(input.messages ?? [])
      .filter((message): message is ProjectNeedsYouMessageInput & { agenda: ProjectAgenda } =>
        Boolean(message.agenda)
      )
      .map((message) => ({
        planId: message.id,
        groupId: message.groupId,
        ...(message.threadId ? { threadId: message.threadId } : {}),
        sourceMessageId: message.id,
        createdAt: message.createdAt,
        agenda: message.agenda
      }))
  ]

  for (const entry of combinedAgendas) {
    const group = eligibleGroups.get(entry.groupId)
    if (!group) {
      continue
    }
    const { agenda } = entry
    if (agenda.phase === 'draft') {
      admit(group, entry.threadId, 'agenda-draft', entry.planId, {
        title: sanitizeNeedsYouLine(
          agenda.title,
          'Draft agenda awaiting confirmation',
          NEEDS_YOU_MAX_TITLE_CHARS
        ),
        summary: summarizeAgendaDraft(agenda),
        ...(agenda.lead.name.trim()
          ? { actorName: sanitizeNeedsYouLine(agenda.lead.name, '', 160) }
          : {}),
        sourceMessageId: entry.sourceMessageId,
        planId: entry.planId,
        createdAt: normalizeTimestamp(entry.createdAt)
      })
      continue
    }
    if (agenda.phase !== 'decision' && !hasPendingApprovalAmendment(agenda)) {
      continue
    }
    const actor =
      agenda.pendingAmendment?.status === 'pending'
        ? agenda.pendingAmendment.proposedBy.name
        : agenda.lead.name
    admit(group, entry.threadId, 'decision-required', entry.planId, {
      title: sanitizeNeedsYouLine(agenda.title, 'Decision required', NEEDS_YOU_MAX_TITLE_CHARS),
      summary: summarizeAgendaDecision(agenda),
      ...(actor.trim() ? { actorName: sanitizeNeedsYouLine(actor, '', 160) } : {}),
      sourceMessageId: entry.sourceMessageId,
      planId: entry.planId,
      createdAt: normalizeTimestamp(entry.createdAt)
    })
  }

  for (const entry of selectActiveEvidenceBundles(input.evidenceBundles ?? [])) {
    const group = eligibleGroups.get(entry.groupId)
    if (!group) {
      continue
    }
    const { bundle } = entry
    const titleBase =
      bundle.verdict === 'needs-attention'
        ? 'Evidence ready · Attention required'
        : 'Evidence ready to accept'
    admit(group, entry.threadId, 'evidence-ready', bundle.bundleId, {
      title: sanitizeNeedsYouLine(
        bundle.branch ? `${titleBase} · ${bundle.branch}` : titleBase,
        titleBase,
        NEEDS_YOU_MAX_TITLE_CHARS
      ),
      summary: summarizeEvidenceBundle(bundle),
      ...(entry.actorName?.trim()
        ? { actorName: sanitizeNeedsYouLine(entry.actorName, '', 160) }
        : {}),
      sourceMessageId:
        entry.sourceMessageId ?? bundle.sourceMessageId ?? bundle.planId ?? bundle.bundleId,
      ...(bundle.planId ? { planId: bundle.planId } : {}),
      bundleId: bundle.bundleId,
      createdAt: normalizeTimestamp(bundle.generatedAt)
    })
  }

  return sortNeedsYouItems([...byId.values()])
}

export function filterNeedsYouItems(
  items: readonly NeedsYouItem[],
  filter?: NeedsYouListParams
): NeedsYouItem[] {
  if (!filter) {
    return [...items]
  }
  const kindSet = filter.kinds?.length ? new Set(filter.kinds) : null
  const filtered = items.filter(
    (item) =>
      (!filter.projectId || item.projectId === filter.projectId) &&
      (!filter.groupId || item.groupId === filter.groupId) &&
      (!kindSet || kindSet.has(item.kind))
  )
  return filter.limit !== undefined ? filtered.slice(0, filter.limit) : filtered
}
