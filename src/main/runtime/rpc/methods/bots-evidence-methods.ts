import { resolve } from 'node:path'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import {
  BotGroupEvidenceAcceptParamsSchema,
  BotGroupEvidenceExportHtmlParamsSchema,
  BotGroupEvidenceReadParamsSchema,
  computeEvidenceVerdict,
  type BotGroupEvidenceAcceptParams,
  type EvidenceBundle
} from '../../../../shared/bots/evidence-bundle'
import { OrcaDiagnosticError } from '../../../../shared/errors/orca-diagnostic-error'
import { runtimeBotGroups } from '../../../bots/bot-group-runtime'
import {
  acceptEvidenceFolderDelivery,
  acceptEvidenceGitDelivery,
  type EvidenceFolderAcceptResult,
  type EvidenceGitAcceptResult
} from '../../../bots/project-evidence-accept'
import {
  AGENDA_ARTIFACTS_DIR_NAME,
  readEvidenceBundle,
  resolveEvidenceBundlesRoot
} from '../../../bots/project-evidence-assembler'
import {
  exportEvidenceBundleFile,
  type EvidenceExportFormat,
  type ExportEvidenceBundleFileOptions,
  type ExportEvidenceBundleFileResult
} from '../../../bots/project-evidence-export'
import { getCanonicalUserDataPath } from '../../../persistence/loading-store/user-data-path'
import { assertBotGroupOwner } from './bot-groups'
import { defineMethod, type RpcContext } from '../core'

export type BotsEvidenceReadResult = { bundle: EvidenceBundle }

export type BotsEvidenceAcceptResult =
  | {
      ok: true
      bundleId: string
      groupId: string
      workspaceKind: 'git'
      mergedCommit: string
      targetBranch?: string
    }
  | {
      ok: true
      bundleId: string
      groupId: string
      workspaceKind: 'folder'
      appliedFiles: string[]
    }

export type BotsEvidenceExportResult = {
  ok: true
  bundleId: string
  groupId: string
  format: EvidenceExportFormat
  path: string
  bytesWritten: number
}

export type BotsEvidenceRpcDeps = {
  userDataDir?: string
  readBundle?: (
    groupId: string,
    bundleId: string,
    options?: { userDataDir?: string }
  ) => Promise<EvidenceBundle | null>
  exportBundleFile?: (
    bundle: EvidenceBundle,
    options?: ExportEvidenceBundleFileOptions
  ) => Promise<ExportEvidenceBundleFileResult>
  getGroup?: (context: RpcContext, groupId: string) => BotGroup
  acceptGitDelivery?: (args: {
    context: RpcContext
    group: BotGroup
    bundle: EvidenceBundle
    targetBranch?: string
  }) => Promise<EvidenceGitAcceptResult>
  acceptFolderDelivery?: (args: {
    context: RpcContext
    group: BotGroup
    bundle: EvidenceBundle
    paths?: BotGroupEvidenceAcceptParams['paths']
  }) => Promise<EvidenceFolderAcceptResult>
}

function defaultGetGroup(context: RpcContext, groupId: string): BotGroup {
  return runtimeBotGroups(context.runtime).store.get(groupId)
}

function resolveAllowedRoots(group: BotGroup, userDataDir?: string) {
  const baseDir = userDataDir ?? getCanonicalUserDataPath()
  const bundlesRoot = resolveEvidenceBundlesRoot(userDataDir)
  const agendaArtifactsRoot = resolve(baseDir, AGENDA_ARTIFACTS_DIR_NAME)
  const workspacePath = group.taskWorkspace?.path
  return {
    allowedVisualRoots: [
      ...(workspacePath ? [workspacePath] : []),
      agendaArtifactsRoot,
      bundlesRoot
    ],
    allowedExportRoots: [bundlesRoot, ...(workspacePath ? [workspacePath] : [])]
  }
}

export function createBotsEvidenceRpcMethods(deps: BotsEvidenceRpcDeps = {}) {
  const readBundle = deps.readBundle ?? readEvidenceBundle
  const exportBundle = deps.exportBundleFile ?? exportEvidenceBundleFile
  const getGroup = deps.getGroup ?? defaultGetGroup
  const acceptGit =
    deps.acceptGitDelivery ??
    (({ context, group, bundle, targetBranch }) =>
      acceptEvidenceGitDelivery({ runtime: context.runtime, group, bundle, targetBranch }))
  const acceptFolder =
    deps.acceptFolderDelivery ??
    (({ context, group, paths }) =>
      acceptEvidenceFolderDelivery({ runtime: context.runtime, group, paths }))

  const loadVerifiedBundle = async (groupId: string, bundleId: string): Promise<EvidenceBundle> => {
    const bundle = await readBundle(groupId, bundleId, { userDataDir: deps.userDataDir })
    if (!bundle) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Evidence bundle "${bundleId}" was not found for this group.`,
        {
          remediation: 'Refresh the conversation timeline to load the latest evidence bundle.',
          details: { groupId, bundleId }
        }
      )
    }
    return bundle
  }

  return [
    defineMethod({
      name: 'bots.groups.evidence.read',
      permission: 'workspace',
      params: BotGroupEvidenceReadParamsSchema,
      handler: async ({ groupId, bundleId }, context): Promise<BotsEvidenceReadResult> => {
        assertBotGroupOwner(context)
        context.runtime.bots.assertEnabled()
        getGroup(context, groupId)
        return { bundle: await loadVerifiedBundle(groupId, bundleId) }
      }
    }),
    defineMethod({
      name: 'bots.groups.evidence.accept',
      permission: 'workspace',
      params: BotGroupEvidenceAcceptParamsSchema,
      handler: async (params, context): Promise<BotsEvidenceAcceptResult> => {
        assertBotGroupOwner(context)
        context.runtime.bots.assertEnabled()
        const group = getGroup(context, params.groupId)
        const bundle = await loadVerifiedBundle(params.groupId, params.bundleId)

        // Recompute verdict from raw facts so tampered bundles cannot bypass gate/review blockers.
        if (computeEvidenceVerdict(bundle.gateMatrix, bundle.adversarialSummary) === 'blocked') {
          throw new OrcaDiagnosticError(
            'E_GATE_FAILED',
            'Cannot accept a blocked evidence bundle while required gates fail or blocking review findings remain unresolved.',
            {
              remediation:
                'Inspect the failing gate logs or blocking review findings, request a repair turn, and re-verify before accepting.',
              details: { groupId: bundle.groupId, bundleId: bundle.bundleId }
            }
          )
        }

        if (bundle.workspaceKind === 'git') {
          const outcome = await acceptGit({
            context,
            group,
            bundle,
            targetBranch: params.targetBranch
          })
          return {
            ok: true,
            bundleId: bundle.bundleId,
            groupId: bundle.groupId,
            workspaceKind: 'git',
            mergedCommit: outcome.mergedCommit,
            ...(outcome.targetBranch ? { targetBranch: outcome.targetBranch } : {})
          }
        }

        const outcome = await acceptFolder({ context, group, bundle, paths: params.paths })
        return {
          ok: true,
          bundleId: bundle.bundleId,
          groupId: bundle.groupId,
          workspaceKind: 'folder',
          appliedFiles: outcome.appliedFiles
        }
      }
    }),
    defineMethod({
      name: 'bots.groups.evidence.exportHtml',
      permission: 'workspace',
      params: BotGroupEvidenceExportHtmlParamsSchema,
      handler: async (params, context): Promise<BotsEvidenceExportResult> => {
        assertBotGroupOwner(context)
        context.runtime.bots.assertEnabled()
        const group = getGroup(context, params.groupId)
        const bundle = await loadVerifiedBundle(params.groupId, params.bundleId)
        const { allowedExportRoots, allowedVisualRoots } = resolveAllowedRoots(
          group,
          deps.userDataDir
        )
        const exported = await exportBundle(bundle, {
          format: params.format ?? 'html',
          outputPath: params.outputPath,
          userDataDir: deps.userDataDir,
          allowedExportRoots,
          allowedVisualRoots
        })
        return {
          ok: true,
          bundleId: bundle.bundleId,
          groupId: bundle.groupId,
          format: exported.format,
          path: exported.path,
          bytesWritten: exported.bytesWritten
        }
      }
    })
  ] as const
}

export const BOTS_EVIDENCE_METHODS = createBotsEvidenceRpcMethods()
