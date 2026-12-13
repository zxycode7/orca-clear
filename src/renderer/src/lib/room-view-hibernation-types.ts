export const DEFAULT_MAX_WARM_ROOMS = 2
export const DEFAULT_IDLE_HIBERNATION_TTL_MS = 5 * 60 * 1000

export type RoomHibernationReason = 'lru_eviction' | 'idle_ttl'

export type RoomViewResidencyState =
  | {
      kind: 'active'
      enteredAtMs: number
      lastAccessedAtMs: number
    }
  | {
      kind: 'warm'
      warmRank: number
      lastAccessedAtMs: number
      idleSinceMs: number
    }
  | {
      kind: 'hibernated'
      hibernatedAtMs: number
      lastAccessedAtMs: number
      reason: RoomHibernationReason
    }

export type RoomIndexMetadata = {
  unreadCount: number
  lastActivityAtMs: number
  title?: string
  pinned?: boolean
}

export type RoomHibernationSnapshot = {
  roomId: string
  residency: RoomViewResidencyState
  metadata: RoomIndexMetadata
  hasUnsavedDraft: boolean
  draftText: string | null
  heavyCacheAttached: boolean
}

export type RoomHibernationEvent = {
  roomId: string
  reason: RoomHibernationReason
  hibernatedAtMs: number
  releasedHandlers: number
  preservedDraft: string | null
  preservedMetadata: RoomIndexMetadata
}

export type RoomRestoreEvent = {
  roomId: string
  restoredAtMs: number
  previousReason: RoomHibernationReason
  preservedDraft: string | null
  preservedMetadata: RoomIndexMetadata
}

export type RoomHibernationMetrics = {
  totalRooms: number
  activeRoomId: string | null
  warmCount: number
  hibernatedCount: number
  hotCount: number
  totalHibernations: number
  totalRestores: number
  draftsPreservedCount: number
}

export type RoomHibernationPolicyOptions = {
  /** Number of recently visited inactive rooms kept warm alongside the active room. Defaults to 2. */
  maxWarmRooms?: number
  /** Idle duration before a warm background room hibernates. Defaults to 5 minutes. */
  idleTtlMs?: number
  now?: () => number
  onHibernate?: (event: RoomHibernationEvent) => void
  onRestore?: (event: RoomRestoreEvent) => void
  onReleaserError?: (roomId: string, error: unknown) => void
}

export type RoomHibernationRecord = {
  roomId: string
  residency: RoomViewResidencyState
  everHot: boolean
  accessSeq: number
  metadata: RoomIndexMetadata
  draftText: string | null
  releasers: Set<() => void>
}

export function snapshotRoomRecord(record: RoomHibernationRecord): RoomHibernationSnapshot {
  return {
    roomId: record.roomId,
    residency: { ...record.residency },
    metadata: { ...record.metadata },
    hasUnsavedDraft: record.draftText !== null,
    draftText: record.draftText,
    heavyCacheAttached: record.releasers.size > 0
  }
}

export function sortWarmRoomsByRecency(
  records: Iterable<RoomHibernationRecord>
): RoomHibernationRecord[] {
  const warm: RoomHibernationRecord[] = []
  for (const record of records) {
    if (record.residency.kind === 'warm') {
      warm.push(record)
    }
  }
  return warm.sort((a, b) =>
    b.residency.lastAccessedAtMs !== a.residency.lastAccessedAtMs
      ? b.residency.lastAccessedAtMs - a.residency.lastAccessedAtMs
      : b.accessSeq - a.accessSeq
  )
}

export function computeRoomHibernationMetrics(
  records: Map<string, RoomHibernationRecord>,
  activeRoomId: string | null,
  totalHibernations: number,
  totalRestores: number
): RoomHibernationMetrics {
  let warmCount = 0
  let hibernatedCount = 0
  let draftsPreservedCount = 0
  for (const record of records.values()) {
    if (record.residency.kind === 'warm') {
      warmCount += 1
    } else if (record.residency.kind === 'hibernated') {
      hibernatedCount += 1
    }
    if (record.draftText !== null) {
      draftsPreservedCount += 1
    }
  }
  return {
    totalRooms: records.size,
    activeRoomId,
    warmCount,
    hibernatedCount,
    hotCount: warmCount + (activeRoomId ? 1 : 0),
    totalHibernations,
    totalRestores,
    draftsPreservedCount
  }
}
