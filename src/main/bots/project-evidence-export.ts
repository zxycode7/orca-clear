import { mkdir, readFile, stat } from 'node:fs/promises'
import { dirname, extname, resolve } from 'node:path'
import { EvidenceBundleSchema, type EvidenceBundle } from '../../shared/bots/evidence-bundle'
import { OrcaDiagnosticError } from '../../shared/errors/orca-diagnostic-error'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  assertContainedEvidencePath,
  encodeEvidencePathSegment,
  resolveEvidenceBundlesRoot,
  verifyContainedArtifactPath
} from './project-evidence-containment'
import {
  EVIDENCE_RISK_REASON_LABEL,
  EVIDENCE_VERDICT_LABEL,
  formatEvidenceDurationMs,
  formatEvidenceIsoTimestamp,
  renderEvidenceBundleHtml,
  type RenderEvidenceHtmlOptions
} from './project-evidence-export-html'

export { renderEvidenceBundleHtml, type RenderEvidenceHtmlOptions }

export type EvidenceExportFormat = 'html' | 'markdown'

export type ExportEvidenceBundleFileOptions = {
  format?: EvidenceExportFormat
  outputPath?: string
  userDataDir?: string
  allowedExportRoots?: readonly string[]
  allowedVisualRoots?: readonly string[]
  embedVisuals?: boolean
  title?: string
}

export type ExportEvidenceBundleFileResult = {
  path: string
  format: EvidenceExportFormat
  bytesWritten: number
}

const MAX_EMBEDDED_IMAGE_BYTES = 5 * 1024 * 1024

const RASTER_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif'
}

function escapeMarkdownCell(raw: string): string {
  return raw.replace(/\r?\n/gu, ' ').replaceAll('|', '\\|').trim()
}

export function renderEvidenceBundleMarkdown(
  bundleInput: EvidenceBundle,
  options: { title?: string } = {}
): string {
  const bundle = EvidenceBundleSchema.parse(bundleInput)
  const title = options.title?.trim() || 'Verification Evidence Bundle'
  const passedGates = bundle.gateMatrix.filter((gate) => gate.status === 'passed').length
  const totalGates = bundle.gateMatrix.length
  const lines: string[] = [
    `# ${title}`,
    '',
    `- **Verdict:** ${EVIDENCE_VERDICT_LABEL[bundle.verdict]} (\`${bundle.verdict}\`)`,
    `- **Workspace:** \`${bundle.workspaceKind}\`${bundle.branch ? ` · branch \`${bundle.branch}\`` : ''}${bundle.commitSha ? ` · commit \`${bundle.commitSha.slice(0, 7)}\`` : ''}`,
    `- **Changes:** ${bundle.changeStats.filesChanged} files (+${bundle.changeStats.additions} / -${bundle.changeStats.deletions})`,
    `- **Verification Gates:** ${passedGates}/${totalGates} passed`,
    `- **Generated:** ${formatEvidenceIsoTimestamp(bundle.generatedAt)}`,
    `- **Bundle ID:** \`${bundle.bundleId}\` (group \`${bundle.groupId}\`${bundle.planId ? `, plan \`${bundle.planId}\`` : ''})`,
    ''
  ]

  lines.push('## Verification Gate Matrix', '')
  if (bundle.gateMatrix.length === 0) {
    lines.push('_No deterministic verification gates were recorded._', '')
  } else {
    lines.push('| Item | Gate | Policy | Status | Exit | Duration | Log |')
    lines.push('| ---: | :--- | :--- | :--- | ---: | ---: | :--- |')
    for (const gate of bundle.gateMatrix) {
      const policy = gate.required === false ? 'optional' : 'required'
      const exitText = gate.exitCode !== undefined ? String(gate.exitCode) : '—'
      const logText = gate.logArtifactPath ? `\`${escapeMarkdownCell(gate.logArtifactPath)}\`` : '—'
      lines.push(
        `| #${gate.itemNumber} | ${escapeMarkdownCell(gate.gateLabel)} | ${policy} | ${gate.status} | ${exitText} | ${formatEvidenceDurationMs(gate.durationMs)} | ${logText} |`
      )
    }
    lines.push('')
  }

  if (bundle.adversarialSummary?.length) {
    lines.push('## Adversarial Review', '')
    lines.push('| Reviewer | Agent / Model | Lens | Coverage | Verdict | Blocking | Warnings |')
    lines.push('| :--- | :--- | :--- | :--- | :--- | ---: | ---: |')
    for (const entry of bundle.adversarialSummary) {
      const signature = entry.model ? `${entry.agent} · ${entry.model}` : entry.agent
      const coverage = entry.heterogeneous ? 'Heterogeneous' : 'Same-family'
      lines.push(
        `| ${escapeMarkdownCell(entry.reviewerName)} | ${escapeMarkdownCell(signature)} | ${escapeMarkdownCell(entry.lens)} | ${coverage} | ${entry.verdict} | ${entry.blockingCount} | ${entry.warningCount} |`
      )
    }
    lines.push('')
  }

  lines.push('## Risk Spotlight', '')
  if (bundle.riskSpotlight.length === 0) {
    lines.push('_No files triggered static high-risk rules._', '')
  } else {
    lines.push('| File | Signals | Add | Del |')
    lines.push('| :--- | :--- | ---: | ---: |')
    for (const file of bundle.riskSpotlight) {
      const reasons = file.reasons.map((reason) => EVIDENCE_RISK_REASON_LABEL[reason]).join(', ')
      lines.push(
        `| \`${escapeMarkdownCell(file.path)}\` | ${escapeMarkdownCell(reasons)} | +${file.additions} | -${file.deletions} |`
      )
    }
    lines.push('')
  }

  if (bundle.visualProofs.length > 0) {
    lines.push('## Visual Proofs', '')
    for (const proof of bundle.visualProofs) {
      const viewport = proof.viewport ? ` (${proof.viewport})` : ''
      const before = proof.beforePath ? ` · before: \`${proof.beforePath}\`` : ''
      lines.push(
        `- **${escapeMarkdownCell(proof.label)}**${viewport}: \`${proof.afterPath}\`${before}`
      )
    }
    lines.push('')
  }

  return `${lines.join('\n')}`
}

async function loadEmbeddedVisualDataUris(
  bundle: EvidenceBundle,
  allowedVisualRoots: readonly string[]
): Promise<Map<string, string>> {
  const embedded = new Map<string, string>()
  if (bundle.visualProofs.length === 0 || allowedVisualRoots.length === 0) {
    return embedded
  }
  const paths = new Set<string>()
  for (const proof of bundle.visualProofs) {
    paths.add(proof.afterPath)
    if (proof.beforePath) {
      paths.add(proof.beforePath)
    }
  }
  for (const candidate of paths) {
    const mime = RASTER_MIME_BY_EXTENSION[extname(candidate).toLowerCase()]
    if (!mime) {
      continue
    }
    let contained: string
    try {
      contained = await verifyContainedArtifactPath(candidate, allowedVisualRoots, 'visualProof')
    } catch {
      continue
    }
    const info = await stat(contained).catch(() => null)
    if (!info?.isFile() || info.size <= 0 || info.size > MAX_EMBEDDED_IMAGE_BYTES) {
      continue
    }
    const bytes = await readFile(contained)
    embedded.set(candidate, `data:${mime};base64,${bytes.toString('base64')}`)
  }
  return embedded
}

async function resolveExportTargetPath(
  bundle: EvidenceBundle,
  format: EvidenceExportFormat,
  options: ExportEvidenceBundleFileOptions
): Promise<string> {
  const bundlesRoot = resolveEvidenceBundlesRoot(options.userDataDir)
  const extension = format === 'markdown' ? 'md' : 'html'

  if (!options.outputPath?.trim()) {
    const groupSegment = encodeEvidencePathSegment(bundle.groupId, 'groupId')
    const bundleSegment = encodeEvidencePathSegment(bundle.bundleId, 'bundleId')
    const defaultPath = resolve(
      bundlesRoot,
      groupSegment,
      'exports',
      `${bundleSegment}.${extension}`
    )
    return assertContainedEvidencePath(bundlesRoot, defaultPath, { label: 'evidence export file' })
  }

  const verified = await verifyContainedArtifactPath(
    options.outputPath,
    [bundlesRoot, ...(options.allowedExportRoots ?? [])],
    'outputPath'
  )
  if (verified.endsWith('/') || verified.endsWith('\\')) {
    throw new OrcaDiagnosticError(
      'E_WORKSPACE_BOUNDARY',
      'Export outputPath must name a file, not a directory.'
    )
  }
  return verified
}

export async function exportEvidenceBundleFile(
  bundleInput: EvidenceBundle,
  options: ExportEvidenceBundleFileOptions = {}
): Promise<ExportEvidenceBundleFileResult> {
  const bundle = EvidenceBundleSchema.parse(bundleInput)
  const format: EvidenceExportFormat = options.format ?? 'html'
  const targetPath = await resolveExportTargetPath(bundle, format, options)

  const content =
    format === 'markdown'
      ? renderEvidenceBundleMarkdown(bundle, { title: options.title })
      : renderEvidenceBundleHtml(bundle, {
          title: options.title,
          embeddedVisuals:
            options.embedVisuals === false
              ? undefined
              : await loadEmbeddedVisualDataUris(bundle, options.allowedVisualRoots ?? [])
        })

  await mkdir(dirname(targetPath), { recursive: true })
  await writeFileDurable(durableWriteTempPath(targetPath, 'evidence-export'), targetPath, content)
  return {
    path: targetPath,
    format,
    bytesWritten: Buffer.byteLength(content, 'utf8')
  }
}
