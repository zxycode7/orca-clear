import { randomUUID } from 'node:crypto'
import type { z } from 'zod'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { BotGroup, BotGroupCreate } from '../../shared/bots/bot-group'
import { hashCanonical } from '../runtime/rpc/orchestration/mutations/orchestration-mutation-receipt'
import type { BotGroupRuntime } from './bot-group-runtime'

export async function createIdempotentGroup(
  groups: BotGroupRuntime,
  input: z.infer<typeof BotGroupCreate>,
  create: (id: string) => Promise<BotGroup>
): Promise<BotGroup> {
  const requestId = input.clientMutationId
  if (!requestId) {
    return create(randomUUID())
  }
  return runKeyedSerializedOperation(groups.queues, `create:${requestId}`, async () => {
    const db = groups.runtime.getOrchestrationDb()
    const identity = {
      callerFingerprint: 'bot-groups:owner',
      requestId,
      method: 'bots.groups.create',
      payloadHash: hashCanonical(input)
    }
    const begun = db.beginMutationReceipt(identity)
    const checkpoint = begun.row.receipt
    const retry = checkpoint?.startsWith('retry:') === true
    const id = (retry ? checkpoint?.slice(6) : checkpoint) ?? randomUUID()
    if (begun.disposition === 'completed') {
      return groups.store.get(id)
    }
    if (begun.disposition === 'pending' && begun.row.receipt && db.botGroupExists(id)) {
      db.completeMutationReceipt({ ...identity, receipt: id })
      return groups.store.get(id)
    }
    if (begun.disposition === 'pending' && !retry) {
      throw new Error(`Task chat creation ${id} is awaiting reconciliation.`)
    }
    db.checkpointPendingMutationReceipt({ ...identity, receipt: id })
    try {
      const group = await create(id)
      db.completeMutationReceipt({ ...identity, receipt: id })
      return group
    } catch (error) {
      db.checkpointPendingMutationReceipt({ ...identity, receipt: `retry:${id}` })
      throw error
    }
  })
}
