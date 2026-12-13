import * as z from 'zod'
import { BOT_AGENTS, type BotAgent } from '../bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../execution-host/execution-host'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const AGENT_PROBE_STATUSES = ['ready', 'needs-auth', 'missing', 'error'] as const

export const AGENT_CAPABILITY_TAGS = [
  'reasoning',
  'coding',
  'multimodal',
  'fast',
  'local-offline'
] as const

export const LOCAL_AGENT_PROBE_TTL_MS = 60_000
export const LOCAL_AGENT_PROBE_TIMEOUT_MS = 2_500

export const AgentProbeStatusSchema = lazyZodSchema(() => z.enum(AGENT_PROBE_STATUSES))

export const AgentCapabilityTagSchema = lazyZodSchema(() => z.enum(AGENT_CAPABILITY_TAGS))

export const LocalAgentProbeModelSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    label: z.string().min(1),
    supportsReasoningEffort: z.boolean().optional()
  })
)

export const LocalAgentProbeResultSchema = lazyZodSchema(() =>
  z.object({
    agent: z.enum(BOT_AGENTS),
    displayName: z.string().min(1),
    hostId: z.string().min(1),
    status: AgentProbeStatusSchema,
    binaryPath: z.string().min(1).optional(),
    version: z.string().min(1).optional(),
    authSummary: z.string().min(1).optional(),
    loginCommand: z.string().min(1).optional(),
    installHint: z.string().min(1).optional(),
    errorMessage: z.string().min(1).optional(),
    models: z.array(LocalAgentProbeModelSchema),
    capabilityTags: z.array(AgentCapabilityTagSchema),
    probedAt: z.number().int().nonnegative()
  })
)

export const LocalAgentProbeResponseSchema = lazyZodSchema(() =>
  z.object({
    hostId: z.string().min(1),
    probedAt: z.number().int().nonnegative(),
    cached: z.boolean(),
    ttlMs: z.number().int().positive(),
    results: z.array(LocalAgentProbeResultSchema)
  })
)

export const LocalAgentProbeParamsSchema = lazyZodSchema(() =>
  z.object({
    hostId: z.string().min(1).optional(),
    refresh: z.boolean().optional()
  })
)

export type AgentProbeStatus = z.infer<typeof AgentProbeStatusSchema>
export type AgentCapabilityTag = z.infer<typeof AgentCapabilityTagSchema>
export type LocalAgentProbeModel = z.infer<typeof LocalAgentProbeModelSchema>
export type LocalAgentProbeResult = z.infer<typeof LocalAgentProbeResultSchema>
export type LocalAgentProbeResponse = z.infer<typeof LocalAgentProbeResponseSchema>
export type LocalAgentProbeParams = z.infer<typeof LocalAgentProbeParamsSchema>

export type LocalAgentProbeSummary = {
  ready: number
  needsAuth: number
  missing: number
  error: number
  readyAgents: BotAgent[]
}

export function summarizeLocalAgentProbes(
  results: readonly LocalAgentProbeResult[]
): LocalAgentProbeSummary {
  let ready = 0
  let needsAuth = 0
  let missing = 0
  let error = 0
  const readyAgents: BotAgent[] = []
  for (const entry of results) {
    if (entry.status === 'ready') {
      ready += 1
      readyAgents.push(entry.agent)
    } else if (entry.status === 'needs-auth') {
      needsAuth += 1
    } else if (entry.status === 'missing') {
      missing += 1
    } else {
      error += 1
    }
  }
  return { ready, needsAuth, missing, error, readyAgents }
}

export function normalizeProbeHostId(hostId?: string): string {
  const trimmed = hostId?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : LOCAL_EXECUTION_HOST_ID
}
