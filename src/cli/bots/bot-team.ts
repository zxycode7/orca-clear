import { resolve } from 'node:path'
import { TEAM_PACK_ARCHIVE_EXTENSION } from '../../shared/bots/team-pack-schema'
import { toClientDiagnostic } from '../../shared/errors/orca-diagnostic-error'
import { runTeamPackEval } from '../../main/bots/team-packs/team-eval-runner'
import {
  extractTeamPackZipToTempDir,
  isTeamPackArchivePath
} from '../../main/bots/team-packs/team-pack-archive'
import {
  exportTeamPackArchive,
  exportTeamPackToDirectory
} from '../../main/bots/team-packs/team-pack-exporter'
import {
  applyApprovedTeamPack,
  inspectTeamPackForProject
} from '../../main/bots/team-packs/team-pack-importer'
import { validateTeamPackDirectory } from '../../main/bots/team-packs/team-pack-validator'
import { resolveCallerFilePath } from '../arguments/caller-file-path'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag
} from '../arguments/flags'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import { writeDiagnosticError, writeJsonPayload } from '../output/technical-terminal-format'
import {
  buildTeamExportInput,
  parseApproveHashFlags,
  readEvalMatrixFlag,
  resolveTeamPackPathFlag
} from './bot-team-flags'
import {
  formatTeamApplyResult,
  formatTeamEvalReport,
  formatTeamExportResult,
  formatTeamInspectResult,
  formatTeamValidateResult
} from './bot-team-format'

async function runTeamAction(
  json: boolean,
  action: () => Promise<{ payload: unknown; renderHuman: () => string; exitCode?: number }>
): Promise<void> {
  try {
    const { payload, renderHuman, exitCode } = await action()
    if (json) {
      writeJsonPayload(payload)
    } else {
      const rendered = renderHuman()
      if (rendered.length > 0) {
        process.stdout.write(`${rendered}\n`)
      }
    }
    if (exitCode !== undefined && exitCode !== 0) {
      process.exitCode = exitCode
    }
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

export const TEAM_CLI_HANDLERS: Record<string, CommandHandler> = {
  'team validate': async ({ flags, cwd, json }: HandlerContext) => {
    await runTeamAction(json, async () => {
      const sourcePath = resolveTeamPackPathFlag(flags, cwd)
      const extracted = isTeamPackArchivePath(sourcePath)
        ? await extractTeamPackZipToTempDir(sourcePath)
        : null
      try {
        const result = await validateTeamPackDirectory(extracted?.packDir ?? sourcePath)
        if (!result.ok) {
          return {
            payload: { ok: false, error: result.primaryError, issues: result.issues },
            renderHuman: () => {
              writeDiagnosticError(result.primaryError)
              return ''
            },
            exitCode: 1
          }
        }
        return {
          payload: {
            ok: true,
            packId: result.manifest.id,
            version: result.manifest.version,
            manifest: result.manifest,
            roleCount: result.roles.length,
            gateCount: result.gates.length,
            evalCount: result.evals.length,
            warnings: result.warnings
          },
          renderHuman: () => formatTeamValidateResult(result)
        }
      } finally {
        await extracted?.cleanup()
      }
    })
  },

  'team export': async ({ flags, cwd, json }: HandlerContext) => {
    await runTeamAction(json, async () => {
      const exportInput = await buildTeamExportInput(flags, cwd)
      const outFlag =
        getOptionalStringFlag(flags, 'out') ?? `${exportInput.id}${TEAM_PACK_ARCHIVE_EXTENSION}`
      const outPath = resolveCallerFilePath(outFlag, cwd)
      const result = isTeamPackArchivePath(outPath)
        ? await exportTeamPackArchive(exportInput, outPath)
        : await exportTeamPackToDirectory(exportInput, outPath)
      return {
        payload: result,
        renderHuman: () => formatTeamExportResult(result)
      }
    })
  },

  'team import': async ({ flags, cwd, json }: HandlerContext) => {
    await runTeamAction(json, async () => {
      const sourcePath = resolveTeamPackPathFlag(flags, cwd)
      const repoId = getOptionalStringFlag(flags, 'repo') ?? resolve(cwd)
      const hostId = getOptionalStringFlag(flags, 'host')
      const destFlag = getOptionalStringFlag(flags, 'dest')
      const destinationPackDir = destFlag ? resolveCallerFilePath(destFlag, cwd) : undefined
      const approveAll = flags.get('approve-gates') === true
      const approveHashEntries = getRepeatedStringFlag(flags, 'approve-hash')
      const dryRun = flags.get('dry-run') === true

      const inspection = await inspectTeamPackForProject({
        sourcePath,
        repoId,
        hostId
      })
      const hasExplicitApproval = approveAll || approveHashEntries.length > 0
      if (dryRun || (inspection.requiresGateApproval && !hasExplicitApproval)) {
        return {
          payload: { ok: true, applied: false, inspection },
          renderHuman: () => formatTeamInspectResult(inspection),
          exitCode: inspection.requiresGateApproval && !dryRun ? 1 : 0
        }
      }

      const approvedGateCommandHashes =
        approveHashEntries.length > 0
          ? parseApproveHashFlags(approveHashEntries)
          : Object.fromEntries(
              inspection.gateReviews
                .filter((gate) => gate.commandHash)
                .map((gate) => [gate.gateId, gate.commandHash!])
            )

      const applied = await applyApprovedTeamPack({
        sourcePath,
        repoId,
        hostId,
        approvedGateCommandHashes,
        destinationPackDir
      })
      return {
        payload: { ...applied, applied: true },
        renderHuman: () => formatTeamApplyResult(applied)
      }
    })
  },

  'team eval': async ({ flags, cwd, json }: HandlerContext) => {
    await runTeamAction(json, async () => {
      const packPath = resolveTeamPackPathFlag(flags, cwd)
      const projectFlag = getOptionalStringFlag(flags, 'project')
      const projectDir = projectFlag ? resolveCallerFilePath(projectFlag, cwd) : resolve(cwd)
      const caseIds = getRepeatedStringFlag(flags, 'case')
      const maxCases = getOptionalPositiveIntegerFlag(flags, 'max-cases')
      const maxRuns = getOptionalPositiveIntegerFlag(flags, 'max-runs')
      const matrix = await readEvalMatrixFlag(flags, cwd)

      const report = await runTeamPackEval({
        packPath,
        projectDir,
        ...(caseIds.length > 0 ? { caseIds } : {}),
        ...(maxCases !== undefined ? { maxCases } : {}),
        ...(maxRuns !== undefined ? { maxRuns } : {}),
        ...(matrix ? { matrix } : {})
      })
      const failed = report.summary.passedCases < report.summary.totalCases
      return {
        payload: report,
        renderHuman: () => formatTeamEvalReport(report),
        exitCode: failed ? 1 : 0
      }
    })
  }
}
