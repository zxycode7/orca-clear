import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'

// Keep the unacknowledged request with its tab through reconnects and reloads. Another window
// sending the same words deliberately gets its own request.
type PendingSend = { id: string; body: string }
const pending = new Map<string, PendingSend>()

export function reserveProjectChatSend(
  hostId: string,
  roomId: string,
  text: string,
  images: readonly string[],
  whenBusy?: 'discuss'
): { id: string; acknowledge: () => void } {
  const key = `orca.projectChats.pending:${JSON.stringify([hostId, roomId])}`
  const body = JSON.stringify([text, images, ...(whenBusy ? [whenBusy] : [])])
  let request = pending.get(key)
  if (!request) {
    try {
      const stored: unknown = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (
        stored &&
        typeof stored === 'object' &&
        'body' in stored &&
        stored.body === body &&
        'id' in stored &&
        typeof stored.id === 'string'
      ) {
        request = { id: stored.id, body }
      }
    } catch {
      /* The in-memory reservation still covers this connection. */
    }
  }
  if (request?.body !== body) {
    request = { id: createNonSecureContextUuid(), body }
  }
  pending.set(key, request)
  try {
    sessionStorage.setItem(key, JSON.stringify(request))
  } catch {
    /* Storage can be unavailable. */
  }
  return {
    id: request.id,
    acknowledge() {
      if (pending.get(key) !== request) {
        return
      }
      pending.delete(key)
      try {
        sessionStorage.removeItem(key)
      } catch {
        /* No durable reservation to clear. */
      }
    }
  }
}
