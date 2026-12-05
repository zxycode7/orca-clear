import { BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY } from '../../../src/shared/bot-runtime-capabilities'
import { readHostStatusReply } from '../query/host-status-query'
import { readProbedHostCapabilities } from '../transport/connection/host-status-probe-operations'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'

export async function supportsProjectChats(client: RpcClient): Promise<boolean> {
  const reply = await readHostStatusReply(client, { timeoutMs: 15_000, failWhenDisconnected: true })
  return readProbedHostCapabilities(reply)?.includes(BOTS_PROJECT_CHATS_RUNTIME_CAPABILITY) === true
}
