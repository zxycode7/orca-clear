import { createHash } from 'node:crypto'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createPatch } from 'diff'
import {
  TEAM_PACK_DIR_NAME,
  TEAM_PACK_EVALS_DIR,
  TeamPackSlugSchema,
  hasForbiddenMemoryPath
} from '../../../shared/bots/team-pack-schema'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
import {
  buildProposedEvalYaml,
  buildProposedRuleMarkdown,
  type EvalCasePromotionTarget,
  type ReviewAnnotationInput
} from './annotation-rule-formatter'
import {
  isWithinResolvedRoot,
  resolveNearestRealpath,
  validateTeamPackRelativePath
} from './team-pack-path-containment'
import { scanTeamPackText } from './team-pack-security-scan'

export type { EvalCasePromotionTarget, ReviewAnnotationInput }

export type AnnotationPromotionTarget =
  | {
      kind: 'project-rule'
      relativePath: string
      sectionHeading?: string
    }
  | EvalCasePromotionTarget

export type PlanAnnotationPromotionInput = {
  projectRoot: string
  annotations: readonly ReviewAnnotationInput[]
  target: AnnotationPromotionTarget
}

export type AnnotationPromotionPlan = {
  targetKind: AnnotationPromotionTarget['kind']
  targetRelativePath: string
  targetAbsolutePath: string
  isNewFile: boolean
  baseContentHash: string
  proposedContentHash: string
  proposedContent: string
  unifiedDiff: string
  annotationIds: readonly string[]
}

export type ApplyAnnotationPromotionInput = {
  projectRoot: string
  plan: AnnotationPromotionPlan
  confirmed: boolean
  expectedProposedContentHash: string
}

export type AnnotationPromotionApplyResult = {
  ok: true
  targetKind: AnnotationPromotionTarget['kind']
  targetRelativePath: string
  targetAbsolutePath: string
  bytesWritten: number
  proposedContentHash: string
  unifiedDiff: string
}

const ALLOWED_ROOT_RULE_FILES = new Set(['AGENTS.md', 'CLAUDE.md'])
const DEFAULT_RULES_SECTION_HEADING = '## Project Review Rules'

function sha256Text(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`
}

function resolveTargetRelativePath(target: AnnotationPromotionTarget): string {
  if (target.kind === 'eval-case') {
    const parsedId = TeamPackSlugSchema.safeParse(target.caseId)
    if (!parsedId.success) {
      throw new OrcaDiagnosticError(
        'E_AGENDA_INVALID',
        `Invalid eval case id "${target.caseId}". Use lowercase slug characters (a-z, 0-9, -, _).`
      )
    }
    return `${TEAM_PACK_DIR_NAME}/${TEAM_PACK_EVALS_DIR}/${parsedId.data}.yaml`
  }

  if (hasForbiddenMemoryPath(target.relativePath)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Review annotations must promote into project-owned files, never into Bot memory files.'
    )
  }
  const canonical = validateTeamPackRelativePath(target.relativePath, 'promotion target')

  const isRootRuleFile = ALLOWED_ROOT_RULE_FILES.has(canonical)
  const isDocsMarkdown = canonical.startsWith('docs/') && /\.(?:md|markdown)$/i.test(canonical)
  if (!isRootRuleFile && !isDocsMarkdown) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Promotion target "${canonical}" is not an allowed project rule file.`,
      {
        remediation:
          'Target AGENTS.md, docs/<file>.md, or an eval case under .orca-team/evals/<case>.yaml.'
      }
    )
  }
  return canonical
}

async function assertProjectOwnedTarget(
  projectRootInput: string,
  relativePath: string
): Promise<string> {
  const projectRoot = resolve(projectRootInput)
  const rootInfo = await stat(projectRoot).catch(() => null)
  if (!rootInfo?.isDirectory()) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Project directory does not exist: ${projectRoot}`
    )
  }
  const canonical = validateTeamPackRelativePath(relativePath, 'promotion target')
  if (hasForbiddenMemoryPath(canonical)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Cannot write promoted rules to any Bot memory path.'
    )
  }
  const candidate = resolve(projectRoot, canonical)
  if (!isWithinResolvedRoot(projectRoot, candidate, false)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Promotion target "${relativePath}" escapes the project root.`
    )
  }
  const [realRoot, realCandidate] = await Promise.all([
    resolveNearestRealpath(projectRoot),
    resolveNearestRealpath(candidate)
  ])
  if (!isWithinResolvedRoot(realRoot, realCandidate, false)) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      `Promotion target "${relativePath}" resolves via symlink outside the project root.`
    )
  }
  return candidate
}

/** Builds a human-reviewable unified diff promoting annotations to project-owned files without writing. */
export async function planAnnotationPromotion(
  input: PlanAnnotationPromotionInput
): Promise<AnnotationPromotionPlan> {
  if (input.annotations.length === 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      'Select at least one review annotation to promote.'
    )
  }

  const targetRelativePath = resolveTargetRelativePath(input.target)
  const targetAbsolutePath = await assertProjectOwnedTarget(input.projectRoot, targetRelativePath)
  const existing = await readFile(targetAbsolutePath, 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  )

  const baseContent = existing ?? ''
  const proposedContent =
    input.target.kind === 'project-rule'
      ? buildProposedRuleMarkdown(
          baseContent,
          input.annotations,
          input.target.sectionHeading?.trim() || DEFAULT_RULES_SECTION_HEADING
        )
      : buildProposedEvalYaml(input.annotations, input.target)

  const hygieneFindings = scanTeamPackText(proposedContent)
  if (hygieneFindings.length > 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Promoted content failed hygiene check: ${hygieneFindings[0].detail}`
    )
  }

  const unifiedDiff = createPatch(
    targetRelativePath,
    baseContent,
    proposedContent,
    existing === null ? 'new file' : 'current',
    'proposed'
  )

  return {
    targetKind: input.target.kind,
    targetRelativePath,
    targetAbsolutePath,
    isNewFile: existing === null,
    baseContentHash: existing === null ? 'new-file' : sha256Text(baseContent),
    proposedContentHash: sha256Text(proposedContent),
    proposedContent,
    unifiedDiff,
    annotationIds: input.annotations.map((entry) => entry.id)
  }
}

/** Writes a reviewed promotion diff to a project-owned file only after explicit confirmation. */
export async function applyConfirmedAnnotationPromotion(
  input: ApplyAnnotationPromotionInput
): Promise<AnnotationPromotionApplyResult> {
  if (!input.confirmed) {
    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      'Explicit human confirmation is required before writing promoted project rules.',
      { remediation: 'Review the unified diff and pass confirmed=true to apply the patch.' }
    )
  }
  if (input.expectedProposedContentHash !== input.plan.proposedContentHash) {
    throw new OrcaDiagnosticError(
      'E_GATE_APPROVAL_STALE',
      'Confirmed diff hash does not match the staged promotion plan.',
      { remediation: 'Re-generate the promotion preview and confirm the updated diff.' }
    )
  }

  const revalidatedTarget =
    input.plan.targetKind === 'eval-case'
      ? resolveTargetRelativePath({
          kind: 'eval-case',
          caseId: input.plan.targetRelativePath
            .replace(`${TEAM_PACK_DIR_NAME}/${TEAM_PACK_EVALS_DIR}/`, '')
            .replace(/\.yaml$/i, '')
        })
      : resolveTargetRelativePath({
          kind: 'project-rule',
          relativePath: input.plan.targetRelativePath
        })

  const targetAbsolutePath = await assertProjectOwnedTarget(input.projectRoot, revalidatedTarget)
  const currentDisk = await readFile(targetAbsolutePath, 'utf8').catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    }
  )
  const currentHash = currentDisk === null ? 'new-file' : sha256Text(currentDisk)
  if (currentHash !== input.plan.baseContentHash) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_CONFLICT',
      `Target file "${revalidatedTarget}" changed on disk after preview was generated.`,
      {
        remediation:
          'Re-generate the promotion diff against the latest file content and confirm again.'
      }
    )
  }

  await mkdir(dirname(targetAbsolutePath), { recursive: true })
  await writeFile(targetAbsolutePath, input.plan.proposedContent, 'utf8')

  return {
    ok: true,
    targetKind: input.plan.targetKind,
    targetRelativePath: revalidatedTarget,
    targetAbsolutePath,
    bytesWritten: Buffer.byteLength(input.plan.proposedContent, 'utf8'),
    proposedContentHash: input.plan.proposedContentHash,
    unifiedDiff: input.plan.unifiedDiff
  }
}
