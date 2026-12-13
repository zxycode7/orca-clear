import type { LocalAgentProbeResult } from '../../../../shared/bots/local-agent-probe'
import {
  TeamPackApplyParamsSchema,
  TeamPackExportParamsSchema,
  TeamPackInspectParamsSchema,
  TeamPackRunEvalParamsSchema,
  type TeamEvalReport,
  type TeamPackApplyResult,
  type TeamPackInspectionReport
} from '../../../../shared/bots/team-pack-rpc-contracts'
import type { LocalAgentProbeDeps } from '../../../agent-launch/preflight/local-agent-probe-runner'
import {
  runTeamPackEval,
  type TeamEvalTurnExecutor
} from '../../../bots/team-packs/team-eval-runner'
import {
  exportTeamPackArchive,
  exportTeamPackToDirectory,
  type ExportTeamPackArchiveResult,
  type ExportTeamPackDirectoryResult
} from '../../../bots/team-packs/team-pack-exporter'
import {
  applyApprovedTeamPack,
  inspectTeamPackForProject
} from '../../../bots/team-packs/team-pack-importer'
import { getCanonicalUserDataPath } from '../../../persistence/loading-store/user-data-path'
import { defineMethod, type RpcContext } from '../core'
import { assertBotGroupOwner } from './bot-groups'

export type BotsTeamPacksExportResult = ExportTeamPackDirectoryResult | ExportTeamPackArchiveResult

export type BotsTeamPacksRpcDeps = {
  userDataDir?: string
  approvalStorePath?: string
  probeAgents?: (hostId?: string) => Promise<readonly LocalAgentProbeResult[]>
  probeDeps?: LocalAgentProbeDeps
  evalExecutor?: TeamEvalTurnExecutor
  now?: () => number
}

function resolveUserDataDir(override: string | undefined): string | undefined {
  if (override) {
    return override
  }
  try {
    return getCanonicalUserDataPath()
  } catch {
    return undefined
  }
}

function assertTeamPackCaller(context: RpcContext): void {
  assertBotGroupOwner(context)
  context.runtime.bots.assertEnabled()
}

export function createBotsTeamPacksRpcMethods(deps: BotsTeamPacksRpcDeps = {}) {
  return [
    defineMethod({
      name: 'bots.teamPacks.inspect',
      permission: 'workspace',
      params: TeamPackInspectParamsSchema,
      handler: async (params, context): Promise<TeamPackInspectionReport> => {
        assertTeamPackCaller(context)
        const probes = deps.probeAgents ? await deps.probeAgents(params.hostId) : undefined
        return inspectTeamPackForProject({
          sourcePath: params.sourcePath,
          repoId: params.repoId,
          hostId: params.hostId,
          overrides: params.overrides,
          probes,
          probeDeps: deps.probeDeps,
          approvalStorePath: deps.approvalStorePath,
          userDataDir: resolveUserDataDir(deps.userDataDir)
        })
      }
    }),
    defineMethod({
      name: 'bots.teamPacks.apply',
      permission: 'workspace',
      params: TeamPackApplyParamsSchema,
      handler: async (params, context): Promise<TeamPackApplyResult> => {
        assertTeamPackCaller(context)
        const probes = deps.probeAgents ? await deps.probeAgents(params.hostId) : undefined
        return applyApprovedTeamPack({
          sourcePath: params.sourcePath,
          repoId: params.repoId,
          hostId: params.hostId,
          overrides: params.overrides,
          approvedGateCommandHashes: params.approvedGateCommandHashes,
          destinationPackDir: params.destinationPackDir,
          probes,
          probeDeps: deps.probeDeps,
          approvalStorePath: deps.approvalStorePath,
          userDataDir: resolveUserDataDir(deps.userDataDir),
          now: deps.now
        })
      }
    }),
    defineMethod({
      name: 'bots.teamPacks.export',
      permission: 'workspace',
      params: TeamPackExportParamsSchema,
      handler: async (params, context): Promise<BotsTeamPacksExportResult> => {
        assertTeamPackCaller(context)
        const exportInput = {
          id: params.id,
          name: params.name,
          version: params.version,
          license: params.license,
          description: params.description,
          leadRole: params.leadRole,
          defaultAgent: params.defaultAgent,
          roles: params.roles,
          gates: params.gates,
          evals: params.evals
        }
        if (params.format === 'archive') {
          return exportTeamPackArchive(exportInput, params.outputPath)
        }
        return exportTeamPackToDirectory(exportInput, params.outputPath)
      }
    }),
    defineMethod({
      name: 'bots.teamPacks.runEval',
      permission: 'workspace',
      params: TeamPackRunEvalParamsSchema,
      handler: async (params, context): Promise<TeamEvalReport> => {
        assertTeamPackCaller(context)
        return runTeamPackEval({
          packPath: params.packPath,
          projectDir: params.projectDir,
          caseIds: params.caseIds,
          maxCases: params.maxCases,
          maxRuns: params.maxRuns,
          matrix: params.matrix,
          executor: deps.evalExecutor,
          requireApprovedGates: true,
          approvedGateCommandHashes: params.approvedGateCommandHashes,
          signal: context.signal,
          now: deps.now
        })
      }
    })
  ] as const
}

export const BOTS_TEAM_PACKS_METHODS = createBotsTeamPacksRpcMethods()
