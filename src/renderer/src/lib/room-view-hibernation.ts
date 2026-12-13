import {
  computeRoomHibernationMetrics,
  DEFAULT_IDLE_HIBERNATION_TTL_MS,
  DEFAULT_MAX_WARM_ROOMS,
  snapshotRoomRecord,
  sortWarmRoomsByRecency,
  type RoomHibernationEvent,
  type RoomHibernationMetrics,
  type RoomHibernationPolicyOptions,
  type RoomHibernationReason,
  type RoomHibernationRecord,
  type RoomHibernationSnapshot,
  type RoomIndexMetadata,
  type RoomRestoreEvent
} from './room-view-hibernation-types'

export * from './room-view-hibernation-types'

export class RoomViewHibernationManager {
  private readonly maxWarmRooms: number
  private readonly idleTtlMs: number
  private readonly now: () => number
  private readonly onHibernate?: (event: RoomHibernationEvent) => void
  private readonly onRestore?: (event: RoomRestoreEvent) => void
  private readonly onReleaserError?: (roomId: string, error: unknown) => void
  private readonly rooms = new Map<string, RoomHibernationRecord>()
  private readonly listeners = new Set<() => void>()
  private activeRoomId: string | null = null
  private nextAccessSeq = 1
  private totalHibernations = 0
  private totalRestores = 0
  private sweepTimer: ReturnType<typeof setInterval> | null = null

  constructor(options: RoomHibernationPolicyOptions = {}) {
    const maxWarm = options.maxWarmRooms ?? DEFAULT_MAX_WARM_ROOMS
    const ttl = options.idleTtlMs ?? DEFAULT_IDLE_HIBERNATION_TTL_MS
    if (!Number.isInteger(maxWarm) || maxWarm < 0) {
      throw new RangeError(`maxWarmRooms must be a non-negative integer, got ${String(maxWarm)}`)
    }
    if (!Number.isFinite(ttl) || ttl <= 0) {
      throw new RangeError(`idleTtlMs must be a positive finite number, got ${String(ttl)}`)
    }
    this.maxWarmRooms = maxWarm
    this.idleTtlMs = ttl
    this.now = options.now ?? (() => Date.now())
    this.onHibernate = options.onHibernate
    this.onRestore = options.onRestore
    this.onReleaserError = options.onReleaserError
  }

  /** Activate a room, demoting the prior active room to warm and hibernating LRU overflow. */
  activateRoom(
    roomId: string,
    metadataPatch?: Partial<RoomIndexMetadata>
  ): RoomHibernationSnapshot {
    const timestamp = this.now()
    if (this.activeRoomId && this.activeRoomId !== roomId) {
      const previous = this.rooms.get(this.activeRoomId)
      if (previous?.residency.kind === 'active') {
        previous.residency = {
          kind: 'warm',
          warmRank: 1,
          lastAccessedAtMs: timestamp,
          idleSinceMs: timestamp
        }
        previous.accessSeq = this.nextAccessSeq++
      }
    }

    const record = this.ensureRoomRecord(roomId, timestamp)
    const wasHibernatedAfterHot = record.everHot && record.residency.kind === 'hibernated'
    const previousReason =
      record.residency.kind === 'hibernated' ? record.residency.reason : 'lru_eviction'
    if (metadataPatch) {
      record.metadata = { ...record.metadata, ...metadataPatch }
    }
    record.residency = { kind: 'active', enteredAtMs: timestamp, lastAccessedAtMs: timestamp }
    record.everHot = true
    record.accessSeq = this.nextAccessSeq++
    this.activeRoomId = roomId

    if (wasHibernatedAfterHot) {
      this.totalRestores += 1
      this.onRestore?.({
        roomId,
        restoredAtMs: timestamp,
        previousReason,
        preservedDraft: record.draftText,
        preservedMetadata: { ...record.metadata }
      })
    }

    this.rebalanceWarmLru(timestamp)
    this.notifyListeners()
    return snapshotRoomRecord(record)
  }

  /** Hibernate warm background rooms whose idle duration has reached idleTtlMs. */
  sweepIdleRooms(): string[] {
    const timestamp = this.now()
    const hibernated: string[] = []
    for (const record of this.rooms.values()) {
      if (
        record.residency.kind === 'warm' &&
        timestamp - record.residency.idleSinceMs >= this.idleTtlMs
      ) {
        this.transitionToHibernated(record, 'idle_ttl', timestamp)
        hibernated.push(record.roomId)
      }
    }
    if (hibernated.length > 0) {
      this.rebalanceWarmLru(timestamp)
      this.notifyListeners()
    }
    return hibernated
  }

  /** Register a heavy-cache releaser (virtual list, Monaco models, canvas previews) invoked on hibernation. */
  attachHeavyViewReleaser(roomId: string, release: () => void): () => void {
    const record = this.ensureRoomRecord(roomId, this.now())
    if (record.residency.kind === 'hibernated') {
      this.invokeReleaser(roomId, release)
      return () => {}
    }
    record.releasers.add(release)
    return () => {
      record.releasers.delete(release)
    }
  }

  /** Update lightweight room index metadata without waking a hibernated room. */
  updateMetadata(roomId: string, patch: Partial<RoomIndexMetadata>): RoomIndexMetadata {
    const record = this.ensureRoomRecord(roomId, this.now())
    record.metadata = { ...record.metadata, ...patch }
    this.notifyListeners()
    return { ...record.metadata }
  }

  incrementUnread(roomId: string, delta = 1): number {
    const timestamp = this.now()
    const record = this.ensureRoomRecord(roomId, timestamp)
    const unreadCount = Math.max(0, record.metadata.unreadCount + delta)
    record.metadata = { ...record.metadata, unreadCount, lastActivityAtMs: timestamp }
    this.notifyListeners()
    return unreadCount
  }

  clearUnread(roomId: string): void {
    const record = this.rooms.get(roomId)
    if (!record || record.metadata.unreadCount === 0) {
      return
    }
    record.metadata = { ...record.metadata, unreadCount: 0 }
    this.notifyListeners()
  }

  /** Persist or clear an unsaved composer draft without changing residency state. */
  setDraft(roomId: string, draftText: string | null): void {
    const record = this.ensureRoomRecord(roomId, this.now())
    const normalized = draftText && draftText.length > 0 ? draftText : null
    if (record.draftText !== normalized) {
      record.draftText = normalized
      this.notifyListeners()
    }
  }

  getDraft(roomId: string): string | null {
    return this.rooms.get(roomId)?.draftText ?? null
  }

  getRoomSnapshot(roomId: string): RoomHibernationSnapshot | null {
    const record = this.rooms.get(roomId)
    return record ? snapshotRoomRecord(record) : null
  }

  listSnapshots(): RoomHibernationSnapshot[] {
    return Array.from(this.rooms.values(), snapshotRoomRecord)
  }

  isRoomHot(roomId: string): boolean {
    const kind = this.rooms.get(roomId)?.residency.kind
    return kind === 'active' || kind === 'warm'
  }

  isRoomHibernated(roomId: string): boolean {
    return this.rooms.get(roomId)?.residency.kind === 'hibernated'
  }

  getMetrics(): RoomHibernationMetrics {
    return computeRoomHibernationMetrics(
      this.rooms,
      this.activeRoomId,
      this.totalHibernations,
      this.totalRestores
    )
  }

  removeRoom(roomId: string): boolean {
    const record = this.rooms.get(roomId)
    if (!record) {
      return false
    }
    this.drainReleasers(record)
    this.rooms.delete(roomId)
    if (this.activeRoomId === roomId) {
      this.activeRoomId = null
    }
    this.rebalanceWarmLru(this.now())
    this.notifyListeners()
    return true
  }

  startPeriodicSweep(intervalMs = Math.min(30_000, this.idleTtlMs)): () => void {
    this.stopPeriodicSweep()
    const timer = setInterval(() => this.sweepIdleRooms(), Math.max(100, Math.trunc(intervalMs)))
    if (typeof timer === 'object' && 'unref' in timer && typeof timer.unref === 'function') {
      timer.unref()
    }
    this.sweepTimer = timer
    return () => this.stopPeriodicSweep()
  }

  stopPeriodicSweep(): void {
    if (this.sweepTimer !== null) {
      clearInterval(this.sweepTimer)
      this.sweepTimer = null
    }
  }

  dispose(): void {
    this.stopPeriodicSweep()
    for (const record of this.rooms.values()) {
      this.drainReleasers(record)
    }
    this.rooms.clear()
    this.listeners.clear()
    this.activeRoomId = null
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private ensureRoomRecord(roomId: string, timestamp: number): RoomHibernationRecord {
    const existing = this.rooms.get(roomId)
    if (existing) {
      return existing
    }
    const created: RoomHibernationRecord = {
      roomId,
      residency: {
        kind: 'hibernated',
        hibernatedAtMs: timestamp,
        lastAccessedAtMs: timestamp,
        reason: 'lru_eviction'
      },
      everHot: false,
      accessSeq: 0,
      metadata: { unreadCount: 0, lastActivityAtMs: timestamp },
      draftText: null,
      releasers: new Set()
    }
    this.rooms.set(roomId, created)
    return created
  }

  private rebalanceWarmLru(timestamp: number): void {
    const warmRooms = sortWarmRoomsByRecency(this.rooms.values())
    for (let index = 0; index < warmRooms.length; index += 1) {
      const record = warmRooms[index]
      if (index < this.maxWarmRooms && record.residency.kind === 'warm') {
        record.residency = { ...record.residency, warmRank: index + 1 }
      } else {
        this.transitionToHibernated(record, 'lru_eviction', timestamp)
      }
    }
  }

  private transitionToHibernated(
    record: RoomHibernationRecord,
    reason: RoomHibernationReason,
    timestamp: number
  ): void {
    if (record.residency.kind === 'hibernated') {
      return
    }
    record.residency = {
      kind: 'hibernated',
      hibernatedAtMs: timestamp,
      lastAccessedAtMs: record.residency.lastAccessedAtMs,
      reason
    }
    const releasedHandlers = this.drainReleasers(record)
    this.totalHibernations += 1
    this.onHibernate?.({
      roomId: record.roomId,
      reason,
      hibernatedAtMs: timestamp,
      releasedHandlers,
      preservedDraft: record.draftText,
      preservedMetadata: { ...record.metadata }
    })
  }

  private drainReleasers(record: RoomHibernationRecord): number {
    const handlers = Array.from(record.releasers)
    record.releasers.clear()
    for (const release of handlers) {
      this.invokeReleaser(record.roomId, release)
    }
    return handlers.length
  }

  private invokeReleaser(roomId: string, release: () => void): void {
    try {
      release()
    } catch (error) {
      this.onReleaserError?.(roomId, error)
    }
  }

  private notifyListeners(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }
}

export function createRoomViewHibernationManager(
  options?: RoomHibernationPolicyOptions
): RoomViewHibernationManager {
  return new RoomViewHibernationManager(options)
}
