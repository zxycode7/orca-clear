import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import type { BotAgent } from '../../../src/shared/bot-types'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

export type ProjectDirectRequest = {
  pairedHostId: string
  executionHost: ExecutionHostId
  client: RpcClient
  bot: { id: string; name: string }
  agent?: BotAgent
  draft?: string
  resume: boolean
}
let pending: ProjectDirectRequest | null = null
const listeners = new Set<() => void>()
export const readProjectDirectRequest = () => pending
export function subscribeProjectDirectRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
export function requestProjectDirectChat(request: ProjectDirectRequest | null): void {
  pending = request
  for (const listener of listeners) {
    listener()
  }
}
