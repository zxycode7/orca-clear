import { randomUUID } from 'node:crypto'
import { relative, resolve, sep } from 'node:path'
import {
  computeEvidenceVerdict,
  EvidenceBundleSchema,
  type EvidenceAdversarialEntry,
  type EvidenceBundle,
  type EvidenceGateEntry,
  type EvidenceVisualProof
} from '../../shared/bots/evidence-bundle'
import { gitExecFileAsync } from '../git/command-runner/git-exec-file'
import { getCanonicalUserDataPath } from '../persistence/loading-store/user-data-path'
import {
  AGENDA_ARTIFACTS_DIR_NAME,
  assertContainedEvidencePath,
  EVIDENCE_BUNDLES_DIR_NAME,
  resolveEvidenceBundlePath,
  resolveEvidenceBundlesRoot,
  verifyContainedArtifactPath
} from './project-evidence-containment'
import {
  computeEvidenceChangeStats,
  computeEvidenceRiskSpotlight,
  parseGitNumstatOutput,
  type EvidenceChangedFileInput
} from './project-evidence-risk'
import { persistImmutableEvidenceBundleJson } from './project-evidence-store'

export {
  AGENDA_ARTIFACTS_DIR_NAME,
  assertContainedEvidencePath,
  encodeEvidencePathSegment,
  EVIDENCE_BUNDLES_DIR_NAME,
  resolveEvidenceBundlePath,
  resolveEvidenceBundlesRoot,
  verifyContainedArtifactPath
} from './project-evidence-containment'
export {
  classifyEvidenceRiskReasons,
  computeEvidenceChangeStats,
  computeEvidenceRiskSpotlight,
  LARGE_REWRITE_LINE_THRESHOLD,
  MAX_EVIDENCE_RISK_SPOTLIGHT,
  parseGitNumstatOutput,
  type EvidenceChangedFileInput
} from './project-evidence-risk'
export { listEvidenceBundles, readEvidenceBundle } from './project-evidence-store'

export type EvidenceVisualProofInput = {
  id?: string
  label: string
  viewport?: string
  beforePath?: string
  afterPath: string
}

export type AssembleEvidenceBundleInput = {
  bundleId?: string
  groupId: string
  planId?: string
  sourceMessageId?: string
  generatedAt?: number
  workspaceKind: 'git' | 'folder'
  workspacePath?: string
  baseCommit?: string
  commitSha?: string
  branch?: string
  changedFiles?: readonly EvidenceChangedFileInput[]
  gateMatrix: readonly EvidenceGateEntry[]
  adversarialSummary?: readonly EvidenceAdversarialEntry[]
  visualProofs?: readonly EvidenceVisualProofInput[]
  allowedVisualRoots?: readonly string[]
  userDataDir?: string
}

export type AssembledEvidenceBundleResult = {
  bundle: EvidenceBundle
  bundlePath: string
  relativePath: string
}

async function collectGitChangedFiles(
  workspacePath: string,
  baseCommit?: string,
  commitSha?: string
): Promise<EvidenceChangedFileInput[]> {
  const diffRange = baseCommit && commitSha ? `${baseCommit}..${commitSha}` : (baseCommit ?? 'HEAD')
  const [numstat, nameStatus] = await Promise.all([
    gitExecFileAsync(['diff', '--numstat', '-z', diffRange], { cwd: workspacePath }),
    gitExecFileAsync(['diff', '--name-status', '-z', diffRange], { cwd: workspacePath })
  ])
  return parseGitNumstatOutput(numstat.stdout, nameStatus.stdout)
}

function buildAllowedRoots(input: AssembleEvidenceBundleInput): string[] {
  const userDataDir = input.userDataDir ?? getCanonicalUserDataPath()
  const roots = [
    ...(input.workspacePath?.trim() ? [resolve(input.workspacePath)] : []),
    resolve(userDataDir, AGENDA_ARTIFACTS_DIR_NAME),
    resolve(userDataDir, EVIDENCE_BUNDLES_DIR_NAME),
    ...(input.allowedVisualRoots ?? []).filter((root) => root.trim()).map((root) => resolve(root))
  ]
  return [...new Set(roots)]
}

async function validateVisualProofs(
  visualProofs: readonly EvidenceVisualProofInput[] | undefined,
  allowedRoots: readonly string[]
): Promise<EvidenceVisualProof[]> {
  if (!visualProofs?.length) {
    return []
  }
  const validated: EvidenceVisualProof[] = []
  for (let index = 0; index < visualProofs.length; index += 1) {
    const proof = visualProofs[index]!
    const afterPath = await verifyContainedArtifactPath(
      proof.afterPath,
      allowedRoots,
      `visualProofs[${index}].afterPath`
    )
    const beforePath = proof.beforePath
      ? await verifyContainedArtifactPath(
          proof.beforePath,
          allowedRoots,
          `visualProofs[${index}].beforePath`
        )
      : undefined
    validated.push({
      id: proof.id?.trim() || `visual-${index + 1}`,
      label: proof.label.trim(),
      ...(proof.viewport?.trim() ? { viewport: proof.viewport.trim() } : {}),
      ...(beforePath ? { beforePath } : {}),
      afterPath
    })
  }
  return validated
}

async function validateGateMatrixLogs(
  gateMatrix: readonly EvidenceGateEntry[],
  allowedRoots: readonly string[]
): Promise<EvidenceGateEntry[]> {
  const validated: EvidenceGateEntry[] = []
  for (let index = 0; index < gateMatrix.length; index += 1) {
    const entry = gateMatrix[index]!
    if (entry.logArtifactPath !== undefined) {
      await verifyContainedArtifactPath(
        entry.logArtifactPath,
        allowedRoots,
        `gateMatrix[${index}].logArtifactPath`
      )
    }
    validated.push({
      itemNumber: entry.itemNumber,
      ...(entry.gateId !== undefined ? { gateId: entry.gateId } : {}),
      gateLabel: entry.gateLabel,
      ...(entry.required !== undefined ? { required: entry.required } : {}),
      status: entry.status,
      ...(entry.exitCode !== undefined ? { exitCode: entry.exitCode } : {}),
      durationMs: Math.max(0, Math.floor(entry.durationMs)),
      ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
      ...(entry.logArtifactPath !== undefined ? { logArtifactPath: entry.logArtifactPath } : {})
    })
  }
  return validated
}

export async function assembleEvidenceBundle(
  input: AssembleEvidenceBundleInput
): Promise<AssembledEvidenceBundleResult> {
  const bundleId = input.bundleId?.trim() || `ev-${randomUUID()}`
  const generatedAt =
    input.generatedAt !== undefined ? Math.max(0, Math.floor(input.generatedAt)) : Date.now()
  const changedFiles =
    input.changedFiles !== undefined
      ? input.changedFiles
      : input.workspaceKind === 'git' && input.workspacePath
        ? await collectGitChangedFiles(input.workspacePath, input.baseCommit, input.commitSha)
        : []

  const allowedRoots = buildAllowedRoots(input)
  const [gateMatrix, visualProofs] = await Promise.all([
    validateGateMatrixLogs(input.gateMatrix, allowedRoots),
    validateVisualProofs(input.visualProofs, allowedRoots)
  ])

  const adversarialSummary = input.adversarialSummary?.length
    ? input.adversarialSummary.map((entry) => ({
        reviewerName: entry.reviewerName,
        agent: entry.agent,
        ...(entry.model !== undefined ? { model: entry.model } : {}),
        lens: entry.lens,
        heterogeneous: entry.heterogeneous,
        verdict: entry.verdict,
        blockingCount: Math.max(0, Math.floor(entry.blockingCount)),
        warningCount: Math.max(0, Math.floor(entry.warningCount))
      }))
    : undefined

  const bundle = EvidenceBundleSchema.parse({
    bundleId,
    groupId: input.groupId,
    ...(input.planId !== undefined ? { planId: input.planId } : {}),
    ...(input.sourceMessageId !== undefined ? { sourceMessageId: input.sourceMessageId } : {}),
    generatedAt,
    workspaceKind: input.workspaceKind,
    ...(input.commitSha !== undefined ? { commitSha: input.commitSha } : {}),
    ...(input.branch !== undefined ? { branch: input.branch } : {}),
    verdict: computeEvidenceVerdict(gateMatrix, adversarialSummary),
    changeStats: computeEvidenceChangeStats(changedFiles),
    riskSpotlight: computeEvidenceRiskSpotlight(changedFiles),
    gateMatrix,
    ...(adversarialSummary !== undefined ? { adversarialSummary } : {}),
    visualProofs
  })

  const root = resolveEvidenceBundlesRoot(input.userDataDir)
  const containedPath = await assertContainedEvidencePath(
    root,
    resolveEvidenceBundlePath(bundle.groupId, bundle.bundleId, input.userDataDir),
    { label: 'evidence bundle file' }
  )
  await persistImmutableEvidenceBundleJson(
    containedPath,
    `${JSON.stringify(bundle, null, 2)}\n`,
    bundle.groupId,
    bundle.bundleId
  )
  return {
    bundle,
    bundlePath: containedPath,
    relativePath: relative(root, containedPath).split(sep).join('/')
  }
}
