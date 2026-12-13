import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_IDLE_HIBERNATION_TTL_MS,
  DEFAULT_MAX_WARM_ROOMS,
  RoomViewHibernationManager,
  type RoomHibernationEvent,
  type RoomRestoreEvent
} from './room-view-hibernation'

describe('RoomViewHibernationManager', () => {
  it('keeps active room plus 2 most recent warm rooms hot and hibernates LRU overflow', () => {
    let clock = 1_000
    const hibernations: RoomHibernationEvent[] = []
    const restores: RoomRestoreEvent[] = []
    const manager = new RoomViewHibernationManager({
      now: () => clock,
      onHibernate: (event) => hibernations.push(event),
      onRestore: (event) => restores.push(event)
    })

    expect(DEFAULT_MAX_WARM_ROOMS).toBe(2)
    expect(DEFAULT_IDLE_HIBERNATION_TTL_MS).toBe(5 * 60 * 1000)

    const releaseRoomA = vi.fn()
    const releaseRoomB = vi.fn()
    const releaseRoomC = vi.fn()

    manager.activateRoom('room-a', { title: 'API Rewrite' })
    manager.attachHeavyViewReleaser('room-a', releaseRoomA)
    manager.setDraft('room-a', 'unsaved reply for API')

    clock += 100
    manager.activateRoom('room-b', { title: 'Desktop Perf' })
    manager.attachHeavyViewReleaser('room-b', releaseRoomB)

    clock += 100
    manager.activateRoom('room-c', { title: 'Release Signing' })
    manager.attachHeavyViewReleaser('room-c', releaseRoomC)

    // 1 active (room-c) + 2 warm (room-b rank 1, room-a rank 2) => 0 hibernations.
    expect(hibernations).toHaveLength(0)
    expect(restores).toHaveLength(0)
    expect(manager.getRoomSnapshot('room-c')?.residency.kind).toBe('active')
    expect(manager.getRoomSnapshot('room-b')?.residency).toMatchObject({
      kind: 'warm',
      warmRank: 1
    })
    expect(manager.getRoomSnapshot('room-a')?.residency).toMatchObject({
      kind: 'warm',
      warmRank: 2
    })

    // Opening a 4th room evicts room-a (oldest warm) immediately while preserving its draft & metadata.
    clock += 100
    manager.activateRoom('room-d', { title: 'Mobile Pairing' })

    expect(releaseRoomA).toHaveBeenCalledTimes(1)
    expect(releaseRoomB).not.toHaveBeenCalled()
    expect(releaseRoomC).not.toHaveBeenCalled()
    expect(manager.isRoomHibernated('room-a')).toBe(true)
    expect(manager.isRoomHot('room-b')).toBe(true)
    expect(manager.isRoomHot('room-c')).toBe(true)
    expect(manager.isRoomHot('room-d')).toBe(true)
    expect(manager.getMetrics()).toMatchObject({
      totalRooms: 4,
      activeRoomId: 'room-d',
      warmCount: 2,
      hibernatedCount: 1,
      hotCount: 3,
      totalHibernations: 1,
      totalRestores: 0,
      draftsPreservedCount: 1
    })
    expect(hibernations[0]).toMatchObject({
      roomId: 'room-a',
      reason: 'lru_eviction',
      releasedHandlers: 1,
      preservedDraft: 'unsaved reply for API',
      preservedMetadata: { title: 'API Rewrite', unreadCount: 0 }
    })

    // Background unread updates on hibernated room-a preserve metadata without waking its heavy cache.
    clock += 50
    manager.incrementUnread('room-a', 3)
    expect(manager.isRoomHibernated('room-a')).toBe(true)
    expect(manager.getRoomSnapshot('room-a')).toMatchObject({
      hasUnsavedDraft: true,
      draftText: 'unsaved reply for API',
      heavyCacheAttached: false,
      metadata: { unreadCount: 3, title: 'API Rewrite' }
    })

    // Switching back to room-a restores it with draft & unread count intact and evicts room-b (oldest warm).
    clock += 50
    manager.activateRoom('room-a')
    expect(restores).toHaveLength(1)
    expect(restores[0]).toMatchObject({
      roomId: 'room-a',
      previousReason: 'lru_eviction',
      preservedDraft: 'unsaved reply for API',
      preservedMetadata: { unreadCount: 3, title: 'API Rewrite' }
    })
    expect(releaseRoomB).toHaveBeenCalledTimes(1)
    expect(manager.isRoomHibernated('room-b')).toBe(true)
    expect(manager.getMetrics().hotCount).toBe(3)
  })

  it('orders same-millisecond switches deterministically via access sequence', () => {
    const fixedNow = (): number => 50_000
    const manager = new RoomViewHibernationManager({ now: fixedNow, maxWarmRooms: 2 })

    manager.activateRoom('r1')
    manager.activateRoom('r2')
    manager.activateRoom('r3')
    manager.activateRoom('r4')

    expect(manager.isRoomHibernated('r1')).toBe(true)
    expect(manager.getRoomSnapshot('r3')?.residency).toMatchObject({ kind: 'warm', warmRank: 1 })
    expect(manager.getRoomSnapshot('r2')?.residency).toMatchObject({ kind: 'warm', warmRank: 2 })
    expect(manager.getRoomSnapshot('r4')?.residency.kind).toBe('active')
  })

  it('hibernates warm rooms after idle TTL while never hibernating the active room', () => {
    let clock = 10_000
    const hibernations: RoomHibernationEvent[] = []
    const manager = new RoomViewHibernationManager({
      now: () => clock,
      idleTtlMs: 300_000,
      onHibernate: (event) => hibernations.push(event)
    })

    const releaseWarm1 = vi.fn()
    const releaseWarm2 = vi.fn()
    const releaseActive = vi.fn()

    manager.activateRoom('warm-1')
    manager.attachHeavyViewReleaser('warm-1', releaseWarm1)

    clock += 60_000
    manager.activateRoom('warm-2')
    manager.attachHeavyViewReleaser('warm-2', releaseWarm2)

    clock += 60_000
    manager.activateRoom('active-room')
    manager.attachHeavyViewReleaser('active-room', releaseActive)

    // Before TTL expires (warm-1 idle for 299_999ms): nothing hibernates.
    clock = 10_000 + 60_000 + 299_999
    expect(manager.sweepIdleRooms()).toEqual([])

    // At warm-1 TTL (idle 300_000ms), warm-1 hibernates; warm-2 is still idle 240_000ms.
    clock = 10_000 + 60_000 + 300_000
    expect(manager.sweepIdleRooms()).toEqual(['warm-1'])
    expect(releaseWarm1).toHaveBeenCalledTimes(1)
    expect(releaseWarm2).not.toHaveBeenCalled()
    expect(manager.getRoomSnapshot('warm-2')?.residency).toMatchObject({
      kind: 'warm',
      warmRank: 1
    })

    // Far past TTL: warm-2 hibernates, active-room stays active forever.
    clock += 3_600_000
    expect(manager.sweepIdleRooms()).toEqual(['warm-2'])
    expect(releaseWarm2).toHaveBeenCalledTimes(1)
    expect(releaseActive).not.toHaveBeenCalled()
    expect(manager.getRoomSnapshot('active-room')?.residency.kind).toBe('active')
    expect(hibernations.map((e) => `${e.roomId}:${e.reason}`)).toEqual([
      'warm-1:idle_ttl',
      'warm-2:idle_ttl'
    ])
  })

  it('isolates releaser errors, immediately releases late attachments, and preserves invariants across 10 rooms', () => {
    let clock = 0
    const errors: string[] = []
    const manager = new RoomViewHibernationManager({
      now: () => (clock += 10),
      maxWarmRooms: 2,
      onReleaserError: (roomId, err) =>
        errors.push(`${roomId}:${err instanceof Error ? err.message : String(err)}`)
    })

    const secondReleaser = vi.fn()
    manager.activateRoom('room-0')
    manager.attachHeavyViewReleaser('room-0', () => {
      throw new Error('monaco model already disposed')
    })
    manager.attachHeavyViewReleaser('room-0', secondReleaser)

    for (let i = 0; i < 10; i += 1) {
      const id = `room-${i}`
      manager.activateRoom(id, { title: `Room ${i}` })
      manager.setDraft(id, `draft-${i}`)
      manager.incrementUnread(id, i)
      expect(manager.getMetrics().hotCount).toBeLessThanOrEqual(3)
    }

    expect(secondReleaser).toHaveBeenCalledTimes(1)
    expect(errors).toEqual(['room-0:monaco model already disposed'])
    expect(manager.getMetrics()).toMatchObject({
      totalRooms: 10,
      hotCount: 3,
      warmCount: 2,
      hibernatedCount: 7,
      draftsPreservedCount: 10
    })

    // Late releaser attached to an already-hibernated room runs immediately instead of leaking.
    const lateReleaser = vi.fn()
    manager.attachHeavyViewReleaser('room-0', lateReleaser)
    expect(lateReleaser).toHaveBeenCalledTimes(1)

    // Every hibernated room retains its exact draft and unread count.
    for (let i = 0; i < 10; i += 1) {
      const snap = manager.getRoomSnapshot(`room-${i}`)
      expect(snap?.draftText).toBe(`draft-${i}`)
      expect(snap?.metadata.unreadCount).toBe(i)
    }

    // Removing a room drains its releasers cleanly.
    const activeReleaser = vi.fn()
    manager.attachHeavyViewReleaser('room-9', activeReleaser)
    expect(manager.removeRoom('room-9')).toBe(true)
    expect(activeReleaser).toHaveBeenCalledTimes(1)
    expect(manager.getRoomSnapshot('room-9')).toBeNull()
  })

  it('rejects invalid policy thresholds', () => {
    expect(() => new RoomViewHibernationManager({ maxWarmRooms: -1 })).toThrow(RangeError)
    expect(() => new RoomViewHibernationManager({ maxWarmRooms: 1.5 })).toThrow(RangeError)
    expect(() => new RoomViewHibernationManager({ idleTtlMs: 0 })).toThrow(RangeError)
    expect(() => new RoomViewHibernationManager({ idleTtlMs: Number.NaN })).toThrow(RangeError)
  })
})
