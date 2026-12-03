import { useCallback, useState, useRef, useEffect } from 'react'
import type {
  ProjectChatHistoryPage,
  ProjectChatHistoryQuery
} from '../../../src/shared/bots/project-chat-history'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { groupHistory } from './bot-group-operations'
import { botFailureMessage } from './bot-failure-message'

type HistoryRead = Pick<
  ProjectChatHistoryQuery,
  'messageId' | 'query' | 'before' | 'offset' | 'author'
>
export function useMobileProjectHistoryRead(
  {
    client,
    groupId,
    threadId
  }: {
    client: Pick<RpcClient, 'sendRequest' | 'onStateChange'>
    groupId: string
    threadId?: string
  },
  initialId?: string,
  onDisconnect?: () => void
) {
  const [page, setPage] = useState<ProjectChatHistoryPage | null>(null)
  const [request, setRequest] = useState<HistoryRead>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const generation = useRef(0)
  const read = useCallback(
    async (input: HistoryRead) => {
      const ticket = ++generation.current
      setBusy(true)
      setError(null)
      if (input.before === undefined) {
        setPage(null)
      }
      setRequest(input)
      try {
        const result = groupHistory.interpret(
          await groupHistory.request(client, { groupId, threadId, ...input })
        )
        if (ticket !== generation.current) {
          return
        }
        setPage((last) =>
          input.before !== undefined && last
            ? { ...result, entries: [...last.entries, ...result.entries] }
            : result
        )
      } catch (cause) {
        if (ticket !== generation.current) {
          return
        }
        setPage(null)
        setError(botFailureMessage(cause) ?? String(cause))
      } finally {
        if (ticket === generation.current) {
          setBusy(false)
        }
      }
    },
    [client, groupId, threadId]
  )
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    void read(initialId ? { messageId: initialId } : {})
    const unsubscribe = client.onStateChange((state) => {
      if (state !== 'connected') {
        invalidate()
        setPage(null)
        setBusy(false)
        onDisconnect?.()
      }
    })
    return () => {
      invalidate()
      unsubscribe()
    }
  }, [client, initialId, read, invalidate, onDisconnect])
  return { page, request, error, busy, read }
}
