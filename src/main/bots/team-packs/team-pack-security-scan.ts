import { parseDocument } from 'yaml'
import { redactBotText, scanBotText, withoutUnsafeText } from '../../../shared/bots/bot-text-scan'
import { OrcaDiagnosticError } from '../../../shared/errors/orca-diagnostic-error'
export {
  assertTeamPackContainedPath,
  isWithinResolvedRoot,
  resolveNearestRealpath,
  validateTeamPackRelativePath,
  walkContainedTeamPackTree,
  type ContainedTreeEntry
} from './team-pack-path-containment'

export type TeamPackTextFindingKind = 'secret' | 'personal-path' | 'hidden-unicode'

export type TeamPackTextFinding = {
  kind: TeamPackTextFindingKind
  line: number
  detail: string
}

const PROVIDER_SECRET_ASSIGNMENT =
  /\b(?:ANTHROPIC|OPENAI|GEMINI|GOOGLE|GITHUB|AWS|SLACK|LINEAR|DEEPSEEK|GROK|OPENROUTER|STRIPE|SUPABASE)_[A-Z0-9_]*(?:KEY|TOKEN|SECRET)\s*[:=]\s*['"]?(?!<|\$\{|\{\{|REDACTED|YOUR_|EXAMPLE)[A-Za-z0-9._+/=-]{8,}/
const BEARER_TOKEN_ASSIGNMENT = /\bAuthorization\s*:\s*Bearer\s+(?!<|\$\{)[A-Za-z0-9._+/=-]{8,}/i
const GENERIC_SECRET_ASSIGNMENT =
  /\b(?:api[_-]?key|secret[_-]?key|access[_-]?token|private[_-]?key|client[_-]?secret|password|passwd)\s*[:=]\s*['"]?(?!<|\$\{|\{\{|REDACTED|YOUR_|EXAMPLE|PLACEHOLDER)[A-Za-z0-9._+/=-]{8,}/i
const PERSONAL_HOST_PATH_PATTERN =
  /(?:^|[\s"'`(=:,]|file:\/\/)([A-Za-z]:\\Users\\[^\s"'`<>]+|\/Users\/[A-Za-z0-9._-]+(?:\/[^\s"'`<>]*)?|\/home\/[A-Za-z0-9._-]+(?:\/[^\s"'`<>]*)?)/g
const DISALLOWED_EXECUTABLE_EXTENSION =
  /\.(?:sh|bash|zsh|bat|cmd|ps1|exe|dll|so|dylib|js|mjs|cjs|ts|mts|cts|py|rb|pl)$/i

export function isDisallowedPackExecutable(relativePath: string): boolean {
  return DISALLOWED_EXECUTABLE_EXTENSION.test(relativePath)
}

export function scanTeamPackText(text: string): TeamPackTextFinding[] {
  const findings: TeamPackTextFinding[] = []
  const secretLines = new Set<number>()
  for (const flag of scanBotText(text)) {
    if (flag.kind === 'secret') {
      secretLines.add(flag.line)
      findings.push({
        kind: 'secret',
        line: flag.line,
        detail: 'Potential secret token or private key detected.'
      })
    } else if (flag.kind === 'hidden-unicode') {
      findings.push({
        kind: 'hidden-unicode',
        line: flag.line,
        detail: 'Hidden control or bidi Unicode character detected.'
      })
    }
  }

  const lines = text.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const lineNumber = index + 1
    if (
      !secretLines.has(lineNumber) &&
      (PROVIDER_SECRET_ASSIGNMENT.test(line) ||
        BEARER_TOKEN_ASSIGNMENT.test(line) ||
        GENERIC_SECRET_ASSIGNMENT.test(line))
    ) {
      findings.push({
        kind: 'secret',
        line: lineNumber,
        detail: 'Potential hardcoded API key, credential, or bearer token detected.'
      })
    }
    PERSONAL_HOST_PATH_PATTERN.lastIndex = 0
    if (PERSONAL_HOST_PATH_PATTERN.test(line)) {
      findings.push({
        kind: 'personal-path',
        line: lineNumber,
        detail: 'Personal host absolute path detected (use project-relative paths instead).'
      })
    }
  }
  return findings
}

export function sanitizeTeamPackExportText(text: string): {
  text: string
  strippedCategories: string[]
} {
  const stripped = new Set<string>()
  const normalized = text.replace(/\r\n?/g, '\n')
  const pathCleaned = normalized
    .split('\n')
    .map((rawLine) => {
      PERSONAL_HOST_PATH_PATTERN.lastIndex = 0
      if (!PERSONAL_HOST_PATH_PATTERN.test(rawLine)) {
        return rawLine
      }
      stripped.add('personal-host-paths')
      PERSONAL_HOST_PATH_PATTERN.lastIndex = 0
      return rawLine.replace(PERSONAL_HOST_PATH_PATTERN, (match, capturedPath: string) => {
        const prefix = match.slice(0, match.length - capturedPath.length)
        return `${prefix}<workspace-path>`
      })
    })
    .join('\n')

  const redacted = redactBotText(pathCleaned)
  if (redacted.leftOut > 0) {
    stripped.add('credentials-or-secrets')
  }
  const cleanLines = redacted.text.split('\n').map((rawLine) => {
    if (
      PROVIDER_SECRET_ASSIGNMENT.test(rawLine) ||
      BEARER_TOKEN_ASSIGNMENT.test(rawLine) ||
      GENERIC_SECRET_ASSIGNMENT.test(rawLine)
    ) {
      stripped.add('credentials-or-secrets')
      return '[redacted-credential]'
    }
    const expanded = rawLine.replace(/\t/g, '  ')
    const safe = withoutUnsafeText(expanded)
    if (safe !== expanded) {
      stripped.add('hidden-unicode')
    }
    return safe
  })
  return { text: cleanLines.join('\n'), strippedCategories: [...stripped] }
}

/** Parses YAML with strict alias/tag limits so untrusted team packs cannot trigger YAML bombs. */
export function parseSafeTeamPackYaml(raw: string, fileLabel: string): Record<string, unknown> {
  const doc = parseDocument(raw, {
    uniqueKeys: true,
    merge: false,
    customTags: []
  })
  if (doc.errors.length > 0) {
    throw new OrcaDiagnosticError(
      'E_AGENDA_INVALID',
      `Invalid YAML in ${fileLabel}: ${doc.errors[0].message}`
    )
  }
  let parsed: unknown
  try {
    parsed = doc.toJS({ maxAliasCount: 0 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'YAML expansion failed'
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `Unsafe YAML in ${fileLabel}: ${message}`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new OrcaDiagnosticError('E_AGENDA_INVALID', `${fileLabel} must contain a YAML mapping.`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null non-array object above.
  return parsed as Record<string, unknown>
}
