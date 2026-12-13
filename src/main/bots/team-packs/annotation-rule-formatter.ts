import { stringify as stringifyYaml } from 'yaml'
import { TeamPackEvalCaseSchema } from '../../../shared/bots/team-pack-schema'
import { sanitizeTeamPackExportText } from './team-pack-security-scan'

export type ReviewAnnotationInput = {
  id: string
  filePath?: string
  line?: number
  title?: string
  comment: string
  severity?: 'blocking' | 'warning' | 'note'
  suggestedRule?: string
}

export type EvalCasePromotionTarget = {
  kind: 'eval-case'
  caseId: string
  title?: string
  gateCommand?: string
  gateLabel?: string
  targetPath?: string
  baseRef?: string
}

function formatRuleBullet(annotation: ReviewAnnotationInput): string {
  const rawRule = (annotation.suggestedRule ?? annotation.comment).trim()
  const cleanRule = sanitizeTeamPackExportText(rawRule).text.replace(/\s+/g, ' ').trim()
  const scope = annotation.filePath
    ? ` (\`${annotation.filePath}${annotation.line ? `:${annotation.line}` : ''}\`)`
    : ''
  const titlePrefix = annotation.title?.trim()
    ? `**${sanitizeTeamPackExportText(annotation.title.trim()).text}**: `
    : ''
  return `- ${titlePrefix}${cleanRule}${scope}`
}

export function buildProposedRuleMarkdown(
  existingContent: string,
  annotations: readonly ReviewAnnotationInput[],
  heading: string
): string {
  const bullets = annotations.map(formatRuleBullet)
  const normalizedExisting = existingContent.replace(/\r\n?/g, '\n')
  if (!normalizedExisting.trim()) {
    return `${heading}\n\n${bullets.join('\n')}\n`
  }

  const lines = normalizedExisting.split('\n')
  const headingIndex = lines.findIndex((line) => line.trim() === heading.trim())
  if (headingIndex === -1) {
    const trimmed = normalizedExisting.trimEnd()
    return `${trimmed}\n\n${heading}\n\n${bullets.join('\n')}\n`
  }

  let insertAt = lines.length
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    if (/^#{1,2}\s/.test(lines[index])) {
      insertAt = index
      break
    }
  }
  while (insertAt > headingIndex + 1 && lines[insertAt - 1].trim() === '') {
    insertAt -= 1
  }
  const nextLines = [...lines.slice(0, insertAt), ...bullets, ...lines.slice(insertAt)]
  return `${nextLines.join('\n').trimEnd()}\n`
}

export function buildProposedEvalYaml(
  annotations: readonly ReviewAnnotationInput[],
  target: EvalCasePromotionTarget
): string {
  const summaryLines = annotations.map((entry) => {
    const clean = sanitizeTeamPackExportText(entry.suggestedRule ?? entry.comment).text.trim()
    const loc = entry.filePath ? ` [${entry.filePath}${entry.line ? `:${entry.line}` : ''}]` : ''
    return `- ${clean}${loc}`
  })
  const firstTitle =
    target.title?.trim() || annotations[0]?.title?.trim() || `Regression check for ${target.caseId}`
  const cleanTitle = sanitizeTeamPackExportText(firstTitle).text.trim()
  const prompt = ['Address and prevent the following human review findings:', ...summaryLines].join(
    '\n'
  )

  const gate = target.gateCommand?.trim()
    ? {
        id: 'verify',
        kind: 'command' as const,
        label: target.gateLabel?.trim() || 'Verification command',
        command: target.gateCommand.trim(),
        required: true
      }
    : {
        id: 'verify-file',
        kind: 'file-exists' as const,
        label: target.gateLabel?.trim() || 'Target file exists',
        targetPath: target.targetPath?.trim() || annotations[0]?.filePath || 'AGENTS.md',
        required: true
      }

  const parsed = TeamPackEvalCaseSchema.parse({
    id: target.caseId,
    title: cleanTitle,
    prompt,
    ...(target.baseRef?.trim() ? { baseRef: target.baseRef.trim() } : {}),
    gates: [gate]
  })
  return stringifyYaml(parsed)
}
