import { probeLocalAgents } from '../../main/agent-launch/preflight/local-agent-probe-runner'
import {
  summarizeLocalAgentProbes,
  type AgentProbeStatus,
  type LocalAgentProbeResponse,
  type LocalAgentProbeResult
} from '../../shared/bots/local-agent-probe'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import type { CommandHandler } from '../dispatch/dispatch'
import { parseHostFlag, resolveHostFlagTarget } from '../hosts/execution-host-flag'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'

const LOCAL_FALLBACK_ERROR_CODES: ReadonlySet<string> = new Set([
  'method_not_found',
  'runtime_unavailable',
  'runtime_not_running',
  'connection_refused'
])

type AnsiPalette = {
  green: (text: string) => string
  amber: (text: string) => string
  red: (text: string) => string
  dim: (text: string) => string
  bold: (text: string) => string
}

function createPalette(useColor: boolean): AnsiPalette {
  const wrap = (code: string) => (text: string) =>
    useColor ? `\u001b[${code}m${text}\u001b[0m` : text
  return {
    green: wrap('32'),
    amber: wrap('33'),
    red: wrap('31'),
    dim: wrap('2'),
    bold: wrap('1')
  }
}

function shouldUseColor(stream: { isTTY?: boolean } = process.stdout): boolean {
  if (!stream.isTTY) {
    return false
  }
  const noColor = process.env.NO_COLOR
  return noColor === undefined || noColor.length === 0
}

function statusBadge(status: AgentProbeStatus, palette: AnsiPalette): string {
  if (status === 'ready') {
    return `${palette.green('●')} ready     `
  }
  if (status === 'needs-auth') {
    return `${palette.amber('●')} needs-auth`
  }
  if (status === 'error') {
    return `${palette.red('×')} error     `
  }
  return `${palette.dim('○')} missing   `
}

function formatDetail(entry: LocalAgentProbeResult, palette: AnsiPalette): string {
  if (entry.status === 'error') {
    return entry.errorMessage ?? entry.authSummary ?? 'CLI probe failed'
  }
  if (entry.status === 'needs-auth') {
    return entry.loginCommand
      ? `Run \`${entry.loginCommand}\``
      : (entry.authSummary ?? 'Sign-in required')
  }
  const parts: string[] = []
  if (entry.binaryPath) {
    parts.push(entry.binaryPath)
  }
  if (entry.models.length > 0) {
    parts.push(`${entry.models.length} model${entry.models.length === 1 ? '' : 's'}`)
  }
  if (entry.authSummary) {
    parts.push(entry.authSummary)
  }
  return parts.length > 0 ? palette.dim(parts.join(' · ')) : ''
}

export function formatAgentDoctor(
  response: LocalAgentProbeResponse,
  options: { useColor?: boolean } = {}
): string {
  const palette = createPalette(options.useColor ?? shouldUseColor())
  const summary = summarizeLocalAgentProbes(response.results)
  const lines: string[] = []

  const cacheNote = response.cached ? 'cached' : 'fresh'
  lines.push(
    `${palette.bold(`Agent Doctor (${response.hostId})`)}  ${palette.dim(
      `${summary.ready} ready · ${summary.needsAuth} needs-auth · ${summary.error} error · ${summary.missing} missing · ${cacheNote}`
    )}`
  )
  lines.push('')

  const active = response.results.filter((entry) => entry.status !== 'missing')
  const missing = response.results.filter((entry) => entry.status === 'missing')

  if (active.length === 0) {
    lines.push('No supported agent CLIs detected on this host.')
  } else {
    const labelWidth = Math.max(
      14,
      ...active.map((entry) => `${entry.displayName} (${entry.agent})`.length)
    )
    const versionWidth = Math.max(8, ...active.map((entry) => (entry.version ?? '-').length))

    for (const entry of active) {
      const nameCol = `${entry.displayName} (${entry.agent})`.padEnd(labelWidth)
      const versionCol = (entry.version ?? '-').padEnd(versionWidth)
      const detail = formatDetail(entry, palette)
      lines.push(
        `  ${statusBadge(entry.status, palette)}  ${nameCol}  ${palette.dim(versionCol)}  ${detail}`.trimEnd()
      )
    }
  }

  if (missing.length > 0) {
    lines.push('')
    const preview = missing
      .slice(0, 6)
      .map((entry) => entry.agent)
      .join(', ')
    const suffix = missing.length > 6 ? `, +${missing.length - 6} more` : ''
    lines.push(palette.dim(`Not installed (${missing.length}): ${preview}${suffix}`))
  }

  const remediations: string[] = []
  for (const entry of active) {
    if (entry.status === 'needs-auth' && entry.loginCommand) {
      remediations.push(`Sign in to ${entry.displayName}: ${entry.loginCommand}`)
    }
  }
  if (summary.ready === 0 && remediations.length === 0) {
    const primary = missing[0]
    if (primary?.installHint) {
      remediations.push(`Install ${primary.displayName}: ${primary.installHint}`)
    }
  }
  if (remediations.length > 0) {
    lines.push('')
    lines.push(palette.bold('Next steps:'))
    for (const step of remediations.slice(0, 3)) {
      lines.push(`  ${step}`)
    }
  }

  return lines.join('\n')
}

async function runLocalProbeEnvelope(
  refresh: boolean
): Promise<RuntimeRpcSuccess<LocalAgentProbeResponse>> {
  const result = await probeLocalAgents({ hostId: LOCAL_EXECUTION_HOST_ID, refresh })
  return {
    id: 'local-agent-doctor',
    ok: true,
    result,
    _meta: { runtimeId: 'local-cli' }
  }
}

export const AGENT_DOCTOR_HANDLERS: Record<string, CommandHandler> = {
  'agent doctor': async ({ flags, client, json }) => {
    const refresh = flags.get('refresh') === true
    const rawHost = parseHostFlag(flags)
    const explicitlyLocal = rawHost === undefined || rawHost.kind === 'local'
    const remoteEnvSelected =
      flags.has('environment') ||
      flags.has('pairing-code') ||
      Boolean(process.env.ORCA_ENVIRONMENT?.trim() || process.env.ORCA_PAIRING_CODE?.trim())

    if (explicitlyLocal && !remoteEnvSelected) {
      try {
        const response = await client.call<LocalAgentProbeResponse>('bots.agents.probe', {
          hostId: LOCAL_EXECUTION_HOST_ID,
          ...(refresh ? { refresh: true } : {})
        })
        printResult(response, json, formatAgentDoctor)
        return
      } catch (error) {
        if (error instanceof RuntimeClientError && LOCAL_FALLBACK_ERROR_CODES.has(error.code)) {
          const fallback = await runLocalProbeEnvelope(refresh)
          printResult(fallback, json, formatAgentDoctor)
          return
        }
        throw error
      }
    }

    const resolvedHost = rawHost ? await resolveHostFlagTarget(flags, client) : undefined
    const hostId = resolvedHost?.id ?? LOCAL_EXECUTION_HOST_ID
    try {
      const response = await client.call<LocalAgentProbeResponse>('bots.agents.probe', {
        hostId,
        ...(refresh ? { refresh: true } : {})
      })
      printResult(response, json, formatAgentDoctor)
    } catch (error) {
      if (error instanceof RuntimeClientError && error.code === 'method_not_found') {
        throw new RuntimeClientError(
          'incompatible_runtime',
          'Update Orca on the target host to run `orca agent doctor` remotely.',
          {
            nextSteps: ['Update Orca on the selected host and re-run `orca agent doctor`.']
          }
        )
      }
      throw error
    }
  }
}
