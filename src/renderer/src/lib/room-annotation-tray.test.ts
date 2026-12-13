import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  extractAnnotationAnchorsFromMarkdown,
  formatAnnotationBatchMessage,
  type ArtifactAnnotationDraft
} from '../../../shared/bots/artifact-annotation'
import {
  MAX_ROOM_ANNOTATIONS,
  addAnnotation,
  clearRoomAnnotations,
  listRoomAnnotations,
  removeAnnotation,
  subscribeRoomAnnotations
} from './room-annotation-tray'

const ROOMS_TO_CLEAN: [string, string][] = []

function track(hostId: string, groupId: string): [string, string] {
  ROOMS_TO_CLEAN.push([hostId, groupId])
  return [hostId, groupId]
}

function makeDraft(
  overrides: Partial<ArtifactAnnotationDraft> & Pick<ArtifactAnnotationDraft, 'id' | 'groupId'>
): ArtifactAnnotationDraft {
  return {
    anchor: {
      kind: 'diff-line',
      filePath: 'src/shared/bots/evidence-bundle.ts',
      commitSha: '425162b8c9d4e5f6',
      startLine: 18,
      endLine: 24,
      side: 'new'
    },
    note: 'Verify verdict stays blocked when required gates time out.',
    createdAt: 1_760_000_000_000,
    ...overrides
  }
}

afterEach(() => {
  while (ROOMS_TO_CLEAN.length > 0) {
    const [hostId, groupId] = ROOMS_TO_CLEAN.pop()!
    clearRoomAnnotations(hostId, groupId)
  }
})

describe('room-annotation-tray store invariants', () => {
  it('isolates annotations strictly per (hostId, groupId) including delimiter-edge keys and scopes notifications', () => {
    const [hostA, groupA] = track('local', 'room-alpha')
    const [hostB, groupB] = track('ssh:prod-1', 'room-alpha')
    const [edgeHost1, edgeGroup1] = track('a:b', 'c')
    const [edgeHost2, edgeGroup2] = track('a', 'b:c')

    const notifyA = vi.fn()
    const notifyB = vi.fn()
    const unsubA = subscribeRoomAnnotations(hostA, groupA, notifyA)
    const unsubB = subscribeRoomAnnotations(hostB, groupB, notifyB)

    addAnnotation(hostA, groupA, makeDraft({ id: 'n1', groupId: groupA }))
    addAnnotation(edgeHost1, edgeGroup1, makeDraft({ id: 'n-edge', groupId: edgeGroup1 }))

    expect(listRoomAnnotations(hostA, groupA).map((d) => d.id)).toEqual(['n1'])
    expect(listRoomAnnotations(hostB, groupB)).toEqual([])
    expect(listRoomAnnotations(edgeHost1, edgeGroup1).map((d) => d.id)).toEqual(['n-edge'])
    expect(listRoomAnnotations(edgeHost2, edgeGroup2)).toEqual([])
    expect(notifyA).toHaveBeenCalledTimes(1)
    expect(notifyB).toHaveBeenCalledTimes(0)

    clearRoomAnnotations(hostA, groupA)
    expect(listRoomAnnotations(hostA, groupA)).toEqual([])
    expect(listRoomAnnotations(edgeHost1, edgeGroup1).map((d) => d.id)).toEqual(['n-edge'])
    expect(notifyA).toHaveBeenCalledTimes(2)
    expect(notifyB).toHaveBeenCalledTimes(0)

    unsubA()
    unsubB()
    addAnnotation(hostA, groupA, makeDraft({ id: 'n2', groupId: groupA }))
    expect(notifyA).toHaveBeenCalledTimes(2)
  })

  it('rejects cross-room groupId mismatches, invalid anchors, and queue overflow above MAX_ROOM_ANNOTATIONS', () => {
    const [hostId, groupId] = track('local', 'room-secure')

    expect(() =>
      addAnnotation(hostId, groupId, makeDraft({ id: 'mismatch', groupId: 'room-other' }))
    ).toThrow(/does not match target room/)

    expect(() =>
      addAnnotation(
        hostId,
        groupId,
        makeDraft({
          id: 'bad-lines',
          groupId,
          anchor: {
            kind: 'diff-line',
            filePath: 'src/index.ts',
            startLine: 40,
            endLine: 12,
            side: 'new'
          }
        })
      )
    ).toThrow(/endLine/)

    for (let i = 0; i < MAX_ROOM_ANNOTATIONS; i++) {
      addAnnotation(hostId, groupId, makeDraft({ id: `cap-${i}`, groupId }))
    }
    expect(listRoomAnnotations(hostId, groupId)).toHaveLength(MAX_ROOM_ANNOTATIONS)
    expect(() =>
      addAnnotation(hostId, groupId, makeDraft({ id: 'cap-overflow', groupId }))
    ).toThrow(/limit reached/)
  })

  it('updates duplicates in place, keeps prior snapshots immutable, and returns stable empty snapshots', () => {
    const [hostId, groupId] = track('local', 'room-immutability')
    const emptyBefore = listRoomAnnotations(hostId, groupId)

    const snap1 = addAnnotation(hostId, groupId, makeDraft({ id: 'a1', groupId, note: 'First' }))
    const snap2 = addAnnotation(hostId, groupId, makeDraft({ id: 'a1', groupId, note: 'Updated' }))
    expect(snap1[0]?.note).toBe('First')
    expect(snap2).toHaveLength(1)
    expect(snap2[0]?.note).toBe('Updated')

    const notify = vi.fn()
    const unsub = subscribeRoomAnnotations(hostId, groupId, notify)
    removeAnnotation(hostId, groupId, 'does-not-exist')
    expect(notify).toHaveBeenCalledTimes(0)

    const afterRemove = removeAnnotation(hostId, groupId, 'a1')
    expect(notify).toHaveBeenCalledTimes(1)
    expect(afterRemove).toBe(emptyBefore)
    unsub()
  })

  it('round-trips all four multi-modal anchor kinds through formatAnnotationBatchMessage', () => {
    const [hostId, groupId] = track('local', 'room-multimodal')

    addAnnotation(hostId, groupId, makeDraft({ id: 'd1', groupId, note: 'Guard null commitSha' }))
    addAnnotation(
      hostId,
      groupId,
      makeDraft({
        id: 'd2',
        groupId,
        note: 'Align primary action height with toolbar',
        anchor: {
          kind: 'browser-element',
          url: 'http://localhost:5173/evidence',
          selector: 'header > button[data-action="accept"]',
          viewport: { width: 1280, height: 800 },
          box: { x: 960, y: 24, w: 140, h: 32 }
        }
      })
    )
    addAnnotation(
      hostId,
      groupId,
      makeDraft({
        id: 'd3',
        groupId,
        note: 'Clarify offline HTML export boundary',
        anchor: {
          kind: 'document-range',
          filePath: 'docs/spatial-workbench-and-evidence.md',
          page: 2,
          quote: '本地自包含 HTML/Markdown 证据归档包'
        }
      })
    )
    addAnnotation(
      hostId,
      groupId,
      makeDraft({
        id: 'd4',
        groupId,
        note: 'Clip bottom inset over safe area',
        anchor: {
          kind: 'visual-point',
          artifactPath: 'artifacts/mobile-after.png',
          normX: 0.52,
          normY: 0.91,
          device: 'iPhone 16 Pro'
        }
      })
    )

    const batch = formatAnnotationBatchMessage(listRoomAnnotations(hostId, groupId), {
      targetMention: 'Builder'
    })
    expect(batch.startsWith('@Builder 4 review annotations:')).toBe(true)
    const extracted = extractAnnotationAnchorsFromMarkdown(batch)
    expect(extracted.map((item) => item.anchor.kind)).toEqual([
      'diff-line',
      'browser-element',
      'document-range',
      'visual-point'
    ])
  })
})
