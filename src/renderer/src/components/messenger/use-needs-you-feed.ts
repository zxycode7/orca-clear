import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { readBotHostIds, readBotHostState, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { callBotRpc } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import type { BotGroup, BotGroupMessage } from '../../../../shared/bots/bot-group'
import type { EvidenceBundle } from '../../../../shared/bots/evidence-bundle'
import {
  DEFAULT_OFFLINE_HOST_BADGE,
  needsYouPriorityForKind,
  sortNeedsYouItems,
  type NeedsYouFeedResponse,
  type NeedsYouHostStatus,
  type NeedsYouItem
} from '../../../../shared/bots/needs-you-feed'
import {
  LOCAL_EXECUTION_HOST_ID,
  normalizeExecutionHostId,
  parseRoutableExecutionHostId,
  type ExecutionHostId
} from '../../../../shared/execution-host/execution-host'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

const REFRESH_DEBOUNCE_MS = 250
const EMPTY_ITEMS: readonly NeedsYouItem[] = []
const EMPTY_HOSTS: readonly NeedsYouHostStatus[] = []

/** Older hosts returning method_not_found for bots.groups.needsYou.list are skipped for the session. */
const unsupportedNeedsYouHosts = new Set<ExecutionHostId>()

type CachedHostSnapshot = { items: NeedsYouItem[]; syncedAt?: number }
type HostFeedResult = { status: NeedsYouHostStatus; items: NeedsYouItem[] }

function isMethodNotFound(error: unknown): boolean {
  return error instanceof RuntimeRpcCallError && error.code === 'method_not_found'
}

function stampLiveItem(hostId: ExecutionHostId, item: NeedsYouItem): NeedsYouItem {
  const { readOnly: _readOnly, offlineBadge: _offlineBadge, ...rest } = item
  const id =
    hostId === LOCAL_EXECUTION_HOST_ID || item.id.startsWith(`${hostId}:`)
      ? item.id
      : item.id.startsWith(`${LOCAL_EXECUTION_HOST_ID}:`)
        ? `${hostId}:${item.id.slice(LOCAL_EXECUTION_HOST_ID.length + 1)}`
        : `${hostId}:${item.id}`
  return { ...rest, id, hostId, priority: needsYouPriorityForKind(item.kind) }
}

function offlineHostResult(
  hostId: ExecutionHostId,
  hostLabel: string,
  cached?: CachedHostSnapshot
): HostFeedResult {
  const badge = DEFAULT_OFFLINE_HOST_BADGE
  return {
    status: {
      hostId,
      hostLabel,
      state: 'offline',
      readOnly: true,
      badge,
      ...(cached?.syncedAt !== undefined ? { lastSyncedAt: cached.syncedAt } : {})
    },
    items: (cached?.items ?? []).map((item) => ({
      ...item,
      hostId,
      priority: needsYouPriorityForKind(item.kind),
      readOnly: true,
      offlineBadge: badge
    }))
  }
}

function compareHostStatus(left: NeedsYouHostStatus, right: NeedsYouHostStatus): number {
  if (left.hostId === LOCAL_EXECUTION_HOST_ID && right.hostId !== LOCAL_EXECUTION_HOST_ID) {
    return -1
  }
  if (right.hostId === LOCAL_EXECUTION_HOST_ID && left.hostId !== LOCAL_EXECUTION_HOST_ID) {
    return 1
  }
  return left.hostId < right.hostId ? -1 : left.hostId > right.hostId ? 1 : 0
}

export type NeedsYouFeedState = {
  items: readonly NeedsYouItem[]
  hosts: readonly NeedsYouHostStatus[]
  pendingCount: number
  loading: boolean
  refresh: () => void
}

export function useNeedsYouFeed({
  enabled,
  hostIds,
  hostLabels
}: {
  enabled: boolean
  hostIds: readonly ExecutionHostId[]
  hostLabels: ReadonlyMap<ExecutionHostId, string>
}): NeedsYouFeedState {
  const t = useTranslate()
  const thisComputerLabel = t('bots.groups.thisComputer', 'This computer')
  const [items, setItems] = useState<readonly NeedsYouItem[]>(EMPTY_ITEMS)
  const [hosts, setHosts] = useState<readonly NeedsYouHostStatus[]>(EMPTY_HOSTS)
  const [loading, setLoading] = useState(false)

  const hostKey = useMemo(() => [...new Set(hostIds)].toSorted().join('\n'), [hostIds])
  const hostLabelsRef = useRef(hostLabels)
  hostLabelsRef.current = hostLabels
  const localLabelRef = useRef(thisComputerLabel)
  localLabelRef.current = thisComputerLabel
  const cacheRef = useRef<Map<ExecutionHostId, CachedHostSnapshot>>(new Map())
  const seqRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const fetchAllHosts = useCallback(() => {
    if (!enabled) {
      return
    }
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const seq = ++seqRef.current

    const configured = hostKey ? (hostKey.split('\n') as ExecutionHostId[]) : []
    const candidateHosts = [...new Set<ExecutionHostId>([...configured, ...readBotHostIds()])]
    if (candidateHosts.length === 0) {
      setItems(EMPTY_ITEMS)
      setHosts(EMPTY_HOSTS)
      setLoading(false)
      return
    }

    setLoading(true)
    const labelFor = (hostId: ExecutionHostId): string =>
      hostLabelsRef.current.get(hostId) ||
      (hostId === LOCAL_EXECUTION_HOST_ID ? localLabelRef.current : hostId)

    const hostTasks = candidateHosts.map(async (hostId): Promise<HostFeedResult | null> => {
      const parsed = parseRoutableExecutionHostId(hostId)
      const hostLabel = labelFor(hostId)
      const cached = cacheRef.current.get(hostId)

      if (!parsed || (parsed.kind !== 'local' && parsed.kind !== 'runtime')) {
        return cached ? offlineHostResult(hostId, hostLabel, cached) : null
      }
      if (readBotHostState(hostId) === 'offline') {
        return offlineHostResult(hostId, hostLabel, cached)
      }
      if (unsupportedNeedsYouHosts.has(hostId)) {
        return null
      }

      try {
        const response = await callBotRpc<NeedsYouFeedResponse>(
          { hostId },
          'bots.groups.needsYou.list',
          {},
          { signal: controller.signal }
        )
        const syncedAt = response.generatedAt || Date.now()
        const stamped = (response.items ?? []).map((item) => stampLiveItem(hostId, item))
        cacheRef.current.set(hostId, { items: stamped, syncedAt })
        return {
          status: {
            hostId,
            hostLabel: response.hosts?.[0]?.hostLabel || hostLabel,
            state: 'online',
            readOnly: false,
            syncedAt
          },
          items: stamped
        }
      } catch (error) {
        if (controller.signal.aborted) {
          return null
        }
        if (isMethodNotFound(error)) {
          unsupportedNeedsYouHosts.add(hostId)
          return null
        }
        return offlineHostResult(hostId, hostLabel, cached)
      }
    })

    void Promise.all(hostTasks).then((results) => {
      if (controller.signal.aborted || seqRef.current !== seq) {
        return
      }
      const nextHosts: NeedsYouHostStatus[] = []
      const mergedById = new Map<string, NeedsYouItem>()
      for (const entry of results) {
        if (!entry) {
          continue
        }
        nextHosts.push(entry.status)
        for (const item of entry.items) {
          mergedById.set(item.id, item)
        }
      }
      nextHosts.sort(compareHostStatus)
      setHosts(nextHosts)
      setItems(sortNeedsYouItems([...mergedById.values()]))
      setLoading(false)
    })
  }, [enabled, hostKey])

  const scheduleRefresh = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current)
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null
      fetchAllHosts()
    }, REFRESH_DEBOUNCE_MS)
  }, [fetchAllHosts])

  useEffect(() => {
    if (!enabled) {
      return
    }
    fetchAllHosts()
    const stopBotEvents = onBotsChanged(() => scheduleRefresh(), undefined, {
      kinds: ['groups', 'bot']
    })
    const stopCatalog = subscribeToBotChanges(() => scheduleRefresh())
    return () => {
      stopBotEvents()
      stopCatalog()
      abortRef.current?.abort()
      abortRef.current = null
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current)
        debounceTimerRef.current = null
      }
    }
  }, [enabled, fetchAllHosts, scheduleRefresh])

  return { items, hosts, pendingCount: items.length, loading, refresh: fetchAllHosts }
}

export async function confirmNeedsYouAgenda(
  item: NeedsYouItem,
  groups: readonly BotGroup[],
  confirmText: string
): Promise<boolean> {
  const group = groups.find((g) => g.id === item.groupId && g.hostId === item.hostId)
  if (!group || !item.planId) {
    return false
  }
  await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.agenda.approve', {
    groupId: group.id,
    threadId: item.threadId,
    revision: group.revision,
    messageId: createNonSecureContextUuid(),
    planId: item.planId,
    text: confirmText
  })
  return true
}

export async function answerNeedsYouClarification(
  item: NeedsYouItem,
  response: string,
  groups: readonly BotGroup[]
): Promise<boolean> {
  const group = groups.find((g) => g.id === item.groupId && g.hostId === item.hostId)
  if (!group) {
    return false
  }
  await callBotRpc<{ message: BotGroupMessage }>(group, 'bots.groups.send', {
    groupId: group.id,
    threadId: item.threadId,
    revision: group.revision,
    messageId: createNonSecureContextUuid(),
    text: response
  })
  return true
}

export async function readNeedsYouEvidenceBundle(
  item: NeedsYouItem
): Promise<EvidenceBundle | null> {
  if (!item.bundleId) {
    return null
  }
  const hostId = normalizeExecutionHostId(item.hostId) ?? LOCAL_EXECUTION_HOST_ID
  const result = await callBotRpc<{ bundle: EvidenceBundle }>(
    { hostId },
    'bots.groups.evidence.read',
    { groupId: item.groupId, bundleId: item.bundleId }
  )
  return result.bundle
}
