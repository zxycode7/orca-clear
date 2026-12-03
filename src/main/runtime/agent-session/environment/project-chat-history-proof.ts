import { timingSafeEqual } from 'node:crypto'
import type { AgentSessionLease } from '../../../../shared/agent-session/lifecycle/agent-session-record'

export type ProjectChatHistorySigner = (sessionId: string, spawnToken: string) => string

export function admitsProjectChatHistory(
  lease: AgentSessionLease,
  proof: string,
  sign: ProjectChatHistorySigner
): boolean {
  const token =
    lease.claimStatus === 'live'
      ? lease.ownerProcess?.spawnToken
      : lease.claimStatus === 'reserved'
        ? lease.reservedSpawnToken
        : null
  if (!token || !/^[a-f0-9]{64}$/.test(proof)) {
    return false
  }
  return timingSafeEqual(
    Buffer.from(sign(lease.sessionId, token), 'hex'),
    Buffer.from(proof, 'hex')
  )
}
