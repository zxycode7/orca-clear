import { readFile } from 'node:fs/promises'
import {
  PROJECT_CHAT_HISTORY_PROOF_ENV,
  readInjectedAgentSessionId
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { AgendaArtifactRef } from '../../shared/bots/project-agenda'
import {
  StructuredAgendaAmendmentPayloadSchema,
  StructuredAgendaCritiquePayloadSchema,
  StructuredAgendaProposalPayloadSchema,
  StructuredAgendaReportPayloadSchema,
  StructuredAgendaReviewPayloadSchema
} from '../../shared/bots/project-agenda-rpc'
import { OrcaDiagnosticError, toClientDiagnostic } from '../../shared/errors/orca-diagnostic-error'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import { getOptionalStringFlag, getRepeatedStringFlag } from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { writeDiagnosticError, writeJsonPayload } from '../output/technical-terminal-format'
import { formatAgendaCritiqueResult, type AgendaCritiqueResult } from './bot-agenda-critique-format'
import {
  formatAgendaAmendResult,
  formatAgendaProposeResult,
  formatAgendaReportResult,
  formatAgendaReviewResult,
  type AgendaAmendResult,
  type AgendaProposeResult,
  type AgendaReportResult,
  type AgendaReviewResult
} from './bot-agenda-format'

const ARTIFACT_KINDS = new Set<AgendaArtifactRef['kind']>([
  'commit',
  'file',
  'screenshot',
  'log',
  'url'
])

function requireProjectChatCredentials(): { sessionId: string; sessionProof: string } {
  const sessionId = readInjectedAgentSessionId()
  const sessionProof = process.env[PROJECT_CHAT_HISTORY_PROOF_ENV]
  if (!sessionId || !sessionProof) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Run `orca bot agenda` from an active project chat member turn.',
      { remediation: 'Invoke this command inside an active project chat bot session.' }
    )
  }
  return { sessionId, sessionProof }
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk))
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readOptionalJsonPayload(
  flags: Map<string, string | boolean>,
  cwd: string,
  required: boolean
): Promise<Record<string, unknown> | null> {
  const file = getOptionalStringFlag(flags, 'file')
  const useStdin = flags.has('stdin')
  if (file && useStdin) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Pass either --file or --stdin, not both.')
  }
  if (!file && !useStdin) {
    if (required) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        'Provide a JSON payload via --file <path> or --stdin.',
        { remediation: 'Pass --file <payload.json> or pipe JSON into --stdin.' }
      )
    }
    return null
  }
  const rawText = useStdin
    ? await readStdinText()
    : await readFile(resolveCallerFilePath(file!, cwd), 'utf8').catch(() => {
        throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Could not read JSON file "${file}".`)
      })
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Input from ${useStdin ? 'stdin' : file} is not valid JSON.`
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', 'Agenda JSON payload must be a JSON object.')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null non-array object above.
  return parsed as Record<string, unknown>
}

export function parseArtifactFlag(raw: string): AgendaArtifactRef {
  const separator = raw.indexOf(':')
  if (separator <= 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Invalid --artifact "${raw}". Expected <kind>:<ref> (for example commit:425162b).`
    )
  }
  const kind = raw.slice(0, separator).trim() as AgendaArtifactRef['kind']
  const ref = raw.slice(separator + 1).trim()
  if (!ARTIFACT_KINDS.has(kind) || !ref) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Invalid --artifact "${raw}". Kind must be one of: commit, file, screenshot, log, url.`
    )
  }
  return { kind, ref }
}

function parseSchemaOrThrow<T>(
  parsed:
    | { success: true; data: T }
    | {
        success: false
        error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }
      }
): T {
  if (parsed.success) {
    return parsed.data
  }
  const issue = parsed.error.issues[0]
  const path = issue?.path.map(String).join('.')
  throw new OrcaDiagnosticError(
    'E_AGENDA_INVALID',
    path ? `${path}: ${issue?.message ?? 'invalid'}` : (issue?.message ?? 'Invalid agenda payload.')
  )
}

function parseItemSelector(raw: string): number | string {
  return /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : raw.trim()
}

async function runAgendaAction(
  json: boolean,
  action: () => Promise<{ payload: unknown; renderHuman: () => string }>
): Promise<void> {
  try {
    const { payload, renderHuman } = await action()
    if (json) {
      writeJsonPayload(payload)
      return
    }
    process.stdout.write(`${renderHuman()}\n`)
  } catch (error) {
    const diagnostic = toClientDiagnostic(error, { code: 'E_AGENDA_INVALID' })
    if (json) {
      writeJsonPayload({ ok: false, error: diagnostic })
    } else {
      writeDiagnosticError(diagnostic)
    }
    process.exitCode = 1
  }
}

export const BOT_AGENDA_HANDLERS: Record<string, CommandHandler> = {
  'bot agenda propose': async ({ flags, client, cwd, json }: HandlerContext) => {
    await runAgendaAction(json, async () => {
      const credentials = requireProjectChatCredentials()
      const raw = await readOptionalJsonPayload(flags, cwd, true)
      const payload = parseSchemaOrThrow(StructuredAgendaProposalPayloadSchema.safeParse(raw))
      const response = await client.call<AgendaProposeResult>('bots.groups.agenda.propose', {
        ...credentials,
        ...payload
      })
      return {
        payload: response.result,
        renderHuman: () => formatAgendaProposeResult(response.result)
      }
    })
  },
  'bot agenda report': async ({ flags, client, cwd, json }: HandlerContext) => {
    await runAgendaAction(json, async () => {
      const credentials = requireProjectChatCredentials()
      const base = (await readOptionalJsonPayload(flags, cwd, false)) ?? {}
      const itemFlag = getOptionalStringFlag(flags, 'item')
      const statusFlag = getOptionalStringFlag(flags, 'status')
      const summaryFlag = getOptionalStringFlag(flags, 'summary')
      const planFlag = getOptionalStringFlag(flags, 'plan')
      const artifactFlags = getRepeatedStringFlag(flags, 'artifact').map(parseArtifactFlag)
      const existingArtifacts = Array.isArray(base.artifacts) ? base.artifacts : []
      const merged = {
        ...base,
        ...(planFlag ? { planId: planFlag } : {}),
        ...(itemFlag ? { item: parseItemSelector(itemFlag) } : {}),
        ...(statusFlag ? { status: statusFlag } : {}),
        ...(summaryFlag ? { summary: summaryFlag } : {}),
        ...(artifactFlags.length > 0 || existingArtifacts.length > 0
          ? { artifacts: [...existingArtifacts, ...artifactFlags] }
          : {})
      }
      const payload = parseSchemaOrThrow(StructuredAgendaReportPayloadSchema.safeParse(merged))
      const response = await client.call<AgendaReportResult>('bots.groups.agenda.report', {
        ...credentials,
        ...payload
      })
      return {
        payload: response.result,
        renderHuman: () => formatAgendaReportResult(response.result)
      }
    })
  },
  'bot agenda amend': async ({ flags, client, cwd, json }: HandlerContext) => {
    await runAgendaAction(json, async () => {
      const credentials = requireProjectChatCredentials()
      const base = (await readOptionalJsonPayload(flags, cwd, true)) ?? {}
      const planFlag = getOptionalStringFlag(flags, 'plan')
      const payload = parseSchemaOrThrow(
        StructuredAgendaAmendmentPayloadSchema.safeParse({
          ...base,
          ...(planFlag ? { planId: planFlag } : {})
        })
      )
      const response = await client.call<AgendaAmendResult>('bots.groups.agenda.amend', {
        ...credentials,
        ...payload
      })
      return {
        payload: response.result,
        renderHuman: () => formatAgendaAmendResult(response.result)
      }
    })
  },
  'bot agenda review': async ({ flags, client, cwd, json }: HandlerContext) => {
    await runAgendaAction(json, async () => {
      const credentials = requireProjectChatCredentials()
      const base = (await readOptionalJsonPayload(flags, cwd, false)) ?? {}
      const planFlag = getOptionalStringFlag(flags, 'plan')
      const verdictFlag = getOptionalStringFlag(flags, 'verdict')
      const summaryFlag = getOptionalStringFlag(flags, 'summary')
      const payload = parseSchemaOrThrow(
        StructuredAgendaReviewPayloadSchema.safeParse({
          ...base,
          ...(planFlag ? { planId: planFlag } : {}),
          ...(verdictFlag ? { verdict: verdictFlag } : {}),
          ...(summaryFlag ? { summary: summaryFlag } : {})
        })
      )
      const response = await client.call<AgendaReviewResult>('bots.groups.agenda.review', {
        ...credentials,
        ...payload
      })
      return {
        payload: response.result,
        renderHuman: () => formatAgendaReviewResult(response.result)
      }
    })
  },
  'bot agenda critique': async ({ flags, client, cwd, json }: HandlerContext) => {
    await runAgendaAction(json, async () => {
      const credentials = requireProjectChatCredentials()
      const base = (await readOptionalJsonPayload(flags, cwd, false)) ?? {}
      const planFlag = getOptionalStringFlag(flags, 'plan')
      const reviewerFlag = getOptionalStringFlag(flags, 'reviewer')
      const verdictFlag = getOptionalStringFlag(flags, 'verdict')
      const summaryFlag = getOptionalStringFlag(flags, 'summary')
      const payload = parseSchemaOrThrow(
        StructuredAgendaCritiquePayloadSchema.safeParse({
          ...base,
          ...(planFlag ? { planId: planFlag } : {}),
          ...(reviewerFlag ? { reviewerId: reviewerFlag } : {}),
          ...(verdictFlag ? { verdict: verdictFlag } : {}),
          ...(summaryFlag ? { summary: summaryFlag } : {})
        })
      )
      const response = await client.call<AgendaCritiqueResult>('bots.groups.agenda.critique', {
        ...credentials,
        ...payload
      })
      return {
        payload: response.result,
        renderHuman: () => formatAgendaCritiqueResult(response.result)
      }
    })
  }
}
