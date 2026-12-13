import {
  countNeedsYouItemsByKind,
  DEFAULT_OFFLINE_HOST_BADGE,
  needsYouPriorityForKind,
  sortNeedsYouItems,
  type NeedsYouFeedResponse,
  type NeedsYouHostStatus,
  type NeedsYouItem
} from '../../shared/bots/needs-you-feed'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'

export type MultiHostNeedsYouFeedInput =
  | {
      hostId: string
      hostLabel?: string
      state: 'online'
      items: readonly NeedsYouItem[]
      syncedAt: number
    }
  | {
      hostId: string
      hostLabel?: string
      state: 'offline'
      lastKnownItems: readonly NeedsYouItem[]
      lastSyncedAt?: number
      badge?: string
    }

export type MergeMultiHostNeedsYouOptions = {
  defaultOfflineBadge?: string
  generatedAt?: number
}

function compareLexical(left: string, right: string): number {
  if (left < right) {
    return -1
  }
  return left > right ? 1 : 0
}

function sanitizeBadge(raw: string | undefined, fallback: string): string {
  const collapsed = (raw ?? '').replace(/\s+/gu, ' ').trim()
  return (collapsed || fallback).slice(0, 120)
}

function normalizeTimestamp(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0
  }
  return Math.floor(value)
}

function hostFeedPrecedence(
  existing: MultiHostNeedsYouFeedInput,
  incoming: MultiHostNeedsYouFeedInput
): MultiHostNeedsYouFeedInput {
  // Reconnecting online replaces an offline snapshot atomically for that host.
  if (existing.state === 'offline' && incoming.state === 'online') {
    return incoming
  }
  if (existing.state === 'online' && incoming.state === 'offline') {
    return existing
  }
  if (existing.state === 'online' && incoming.state === 'online') {
    return incoming.syncedAt >= existing.syncedAt ? incoming : existing
  }
  const existingAt = existing.state === 'offline' ? (existing.lastSyncedAt ?? -1) : -1
  const incomingAt = incoming.state === 'offline' ? (incoming.lastSyncedAt ?? -1) : -1
  return incomingAt >= existingAt ? incoming : existing
}

function compareHostStatus(left: NeedsYouHostStatus, right: NeedsYouHostStatus): number {
  if (left.hostId === LOCAL_EXECUTION_HOST_ID && right.hostId !== LOCAL_EXECUTION_HOST_ID) {
    return -1
  }
  if (right.hostId === LOCAL_EXECUTION_HOST_ID && left.hostId !== LOCAL_EXECUTION_HOST_ID) {
    return 1
  }
  return compareLexical(left.hostId, right.hostId)
}

/**
 * Merges Needs You feeds across local, SSH, and paired hosts in deterministic
 * `(priority ASC, createdAt ASC, id ASC)` order while preserving read-only badges
 * on offline host snapshots and atomically replacing them once a host reconnects.
 */
export function mergeMultiHostNeedsYouFeeds(
  hostFeeds: readonly MultiHostNeedsYouFeedInput[],
  options: MergeMultiHostNeedsYouOptions = {}
): NeedsYouFeedResponse {
  const defaultOfflineBadge = sanitizeBadge(options.defaultOfflineBadge, DEFAULT_OFFLINE_HOST_BADGE)
  const resolvedByHost = new Map<string, MultiHostNeedsYouFeedInput>()

  for (const feed of hostFeeds) {
    const hostId = feed.hostId.trim()
    if (!hostId) {
      continue
    }
    const normalizedFeed: MultiHostNeedsYouFeedInput = { ...feed, hostId }
    const existing = resolvedByHost.get(hostId)
    resolvedByHost.set(
      hostId,
      existing ? hostFeedPrecedence(existing, normalizedFeed) : normalizedFeed
    )
  }

  const hosts: NeedsYouHostStatus[] = []
  const mergedById = new Map<string, NeedsYouItem>()

  for (const feed of resolvedByHost.values()) {
    if (feed.state === 'online') {
      hosts.push({
        hostId: feed.hostId,
        ...(feed.hostLabel?.trim() ? { hostLabel: feed.hostLabel.trim() } : {}),
        state: 'online',
        readOnly: false,
        syncedAt: normalizeTimestamp(feed.syncedAt)
      })
      for (const item of feed.items) {
        const { readOnly: _readOnly, offlineBadge: _badge, ...liveItem } = item
        mergedById.set(liveItem.id, {
          ...liveItem,
          hostId: feed.hostId,
          priority: needsYouPriorityForKind(liveItem.kind)
        })
      }
      continue
    }

    const badge = sanitizeBadge(feed.badge, defaultOfflineBadge)
    hosts.push({
      hostId: feed.hostId,
      ...(feed.hostLabel?.trim() ? { hostLabel: feed.hostLabel.trim() } : {}),
      state: 'offline',
      readOnly: true,
      badge,
      ...(feed.lastSyncedAt !== undefined
        ? { lastSyncedAt: normalizeTimestamp(feed.lastSyncedAt) }
        : {})
    })
    for (const item of feed.lastKnownItems) {
      if (mergedById.has(item.id) && mergedById.get(item.id)?.readOnly !== true) {
        continue
      }
      mergedById.set(item.id, {
        ...item,
        hostId: feed.hostId,
        priority: needsYouPriorityForKind(item.kind),
        readOnly: true,
        offlineBadge: badge
      })
    }
  }

  hosts.sort(compareHostStatus)
  const items = sortNeedsYouItems([...mergedById.values()])
  return {
    items,
    totalCount: items.length,
    countsByKind: countNeedsYouItemsByKind(items),
    hosts,
    generatedAt: normalizeTimestamp(options.generatedAt ?? Date.now())
  }
}
