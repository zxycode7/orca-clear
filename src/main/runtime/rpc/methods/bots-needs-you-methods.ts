import {
  countNeedsYouItemsByKind,
  NeedsYouListParamsSchema,
  type NeedsYouFeedResponse,
  type NeedsYouListParams
} from '../../../../shared/bots/needs-you-feed'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  collectHostProjectNeedsYouFeed,
  type CollectHostNeedsYouOptions
} from '../../../bots/project-needs-you-feed'
import { defineMethod, type RpcContext } from '../core'
import { assertBotGroupOwner } from './bot-groups'

export type BotsNeedsYouRpcDeps = {
  hostId?: string
  hostLabel?: string
  userDataDir?: string
  collectFeed?: (context: RpcContext, params: NeedsYouListParams) => Promise<NeedsYouFeedResponse>
  collectOptions?: Omit<
    CollectHostNeedsYouOptions,
    'hostId' | 'hostLabel' | 'userDataDir' | 'filter'
  >
}

function resolveHostLabel(
  runtime: RpcContext['runtime'],
  explicitLabel?: string
): string | undefined {
  if (explicitLabel?.trim()) {
    return explicitLabel.trim()
  }
  try {
    const machine = runtime.readMachineName?.()
    return machine?.trim() || undefined
  } catch {
    return undefined
  }
}

export function createBotsNeedsYouRpcMethods(deps: BotsNeedsYouRpcDeps = {}) {
  return [
    defineMethod({
      name: 'bots.groups.needsYou.list',
      permission: 'workspace',
      params: NeedsYouListParamsSchema,
      handler: async (params, context): Promise<NeedsYouFeedResponse> => {
        assertBotGroupOwner(context)
        const hostId = deps.hostId?.trim() || LOCAL_EXECUTION_HOST_ID
        const hostLabel = resolveHostLabel(context.runtime, deps.hostLabel)

        if (!context.runtime.bots.enabled()) {
          const now = Date.now()
          return {
            items: [],
            totalCount: 0,
            countsByKind: countNeedsYouItemsByKind([]),
            hosts: [
              {
                hostId,
                ...(hostLabel ? { hostLabel } : {}),
                state: 'online',
                readOnly: false,
                syncedAt: now
              }
            ],
            generatedAt: now
          }
        }

        if (deps.collectFeed) {
          return deps.collectFeed(context, params)
        }

        return collectHostProjectNeedsYouFeed(context.runtime, {
          ...deps.collectOptions,
          hostId,
          hostLabel,
          userDataDir: deps.userDataDir,
          filter: params
        })
      }
    })
  ] as const
}

export const BOTS_NEEDS_YOU_RPC_METHODS = createBotsNeedsYouRpcMethods()
