import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { expect, it } from 'vitest'
import type { RpcResponse } from '../transport/rpc/rpc-wire-types'
import type { ConnectionState } from '../transport/connection/connection-state'
import { useMobileProjectHistoryRead } from './use-mobile-project-history-read'

const page: RpcResponse = {
  id: 'r',
  ok: true,
  result: {
    nextBefore: 2,
    entries: [
      {
        id: 'entry',
        messageId: 'message',
        sequence: 3,
        createdAt: 1,
        text: 'private reply',
        offset: 0,
        length: 13,
        authorId: 'bot',
        authorName: 'Bot',
        attachments: []
      }
    ]
  }
}
type Read = ReturnType<typeof useMobileProjectHistoryRead>

function Snapshot(_props: { state: Read }) {
  return null
}

it('drops cached history and late results on disconnect or denied re-read', async () => {
  let next = Promise.withResolvers<RpcResponse>()
  const listeners = new Set<(state: ConnectionState) => void>()
  const client = {
    sendRequest: () => next.promise,
    onStateChange: (listener: (state: ConnectionState) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  function Reader() {
    const state = useMobileProjectHistoryRead({ client, groupId: 'room' })
    return createElement(Snapshot, { state })
  }
  let renderer: ReactTestRenderer | undefined
  function view(): Read {
    if (!renderer) {
      throw new Error('Missing history reader')
    }
    return renderer.root.findByType(Snapshot).props.state
  }
  try {
    await act(async () => {
      renderer = create(createElement(Reader))
    })
    await act(async () => {
      next.resolve(page)
    })
    expect(view().page?.entries[0].text).toBe('private reply')

    next = Promise.withResolvers<RpcResponse>()
    await act(async () => {
      void view().read({ before: 2 })
    })
    await act(async () => {
      listeners.forEach((fn) => fn('disconnected'))
    })
    expect(view().page).toBeNull()
    await act(async () => {
      next.resolve(page)
    })
    expect(view().page).toBeNull()

    await act(async () => {
      await view().read({ messageId: 'entry' })
    })
    expect(view().page?.entries[0].id).toBe('entry')
    next = Promise.withResolvers<RpcResponse>()
    await act(async () => {
      void view().read({ before: 2 })
    })
    await act(async () => {
      next.resolve({
        id: 'r',
        ok: false,
        error: { code: 'forbidden', message: 'Membership revoked' }
      })
    })
    expect(view().page).toBeNull()
    expect(view().error).toContain('Membership revoked')
  } finally {
    await act(async () => renderer?.unmount())
  }
})
