import type {
  EvidenceChangeStats,
  EvidenceRiskFile,
  EvidenceRiskReason
} from '../../shared/bots/evidence-bundle'

export const MAX_EVIDENCE_RISK_SPOTLIGHT = 5
export const LARGE_REWRITE_LINE_THRESHOLD = 200

const SCHEMA_PATH_SEGMENT_PATTERN =
  /(?:^|\/)(?:migrations?|schema|schemas|prisma|drizzle|sql)(?:\/|$)/iu
const SCHEMA_FILENAME_PATTERN =
  /(?:^|\/)[^/]*(?:schema|migration|tables|ddl)[^/]*\.(?:ts|tsx|js|mjs|cjs|sql|json|prisma|graphql|gql|proto)$/iu
const SCHEMA_EXTENSION_PATTERN = /\.(?:sql|prisma)$/iu

const AUTH_SECURITY_SEGMENT_PATTERN =
  /(?:^|\/)(?:auth|authn|authz|security|permissions?|rbac|acl|crypto|secrets?|tokens?|oauth|sso|caller-gates|access-control)(?:\/|$)/iu
const AUTH_SECURITY_FILENAME_PATTERN =
  /(?:^|\/)[^/]*(?:auth|security|permission|secret|token|crypto|cipher|sandbox|boundary|sanitize|caller-gate)[^/]*\./iu

const PUBLIC_API_SEGMENT_PATTERN =
  /(?:^|\/)(?:rpc|protocol|protocols|contracts?|rpc-contract|api|openapi|graphql|proto|public-api|sdk|preload)(?:\/|$)/iu
const PUBLIC_API_FILENAME_PATTERN =
  /(?:^|\/)[^/]*(?:protocol|contract|rpc|openapi|swagger|public-api)[^/]*\./iu

const RISK_REASON_ORDER: readonly EvidenceRiskReason[] = [
  'auth-or-security',
  'schema-change',
  'public-api',
  'deleted-file',
  'large-rewrite'
]

const RISK_REASON_WEIGHTS: Readonly<Record<EvidenceRiskReason, number>> = {
  'auth-or-security': 50,
  'schema-change': 45,
  'public-api': 35,
  'deleted-file': 30,
  'large-rewrite': 25
}

export type EvidenceChangedFileInput = {
  path: string
  additions: number
  deletions: number
  status?: 'added' | 'modified' | 'deleted' | 'renamed'
}

const normalizePosixPath = (rawPath: string): string =>
  rawPath.replace(/\\/gu, '/').replace(/^\.\//u, '').trim()

const compareLexical = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0

export function classifyEvidenceRiskReasons(file: EvidenceChangedFileInput): EvidenceRiskReason[] {
  const normalizedPath = normalizePosixPath(file.path)
  const reasons = new Set<EvidenceRiskReason>()

  if (
    SCHEMA_PATH_SEGMENT_PATTERN.test(normalizedPath) ||
    SCHEMA_FILENAME_PATTERN.test(normalizedPath) ||
    SCHEMA_EXTENSION_PATTERN.test(normalizedPath)
  ) {
    reasons.add('schema-change')
  }
  if (
    AUTH_SECURITY_SEGMENT_PATTERN.test(normalizedPath) ||
    AUTH_SECURITY_FILENAME_PATTERN.test(normalizedPath)
  ) {
    reasons.add('auth-or-security')
  }
  if (
    PUBLIC_API_SEGMENT_PATTERN.test(normalizedPath) ||
    PUBLIC_API_FILENAME_PATTERN.test(normalizedPath)
  ) {
    reasons.add('public-api')
  }
  if (file.status === 'deleted') {
    reasons.add('deleted-file')
  }
  if (
    Math.max(0, Math.floor(file.additions)) + Math.max(0, Math.floor(file.deletions)) >
    LARGE_REWRITE_LINE_THRESHOLD
  ) {
    reasons.add('large-rewrite')
  }

  return RISK_REASON_ORDER.filter((reason) => reasons.has(reason))
}

function normalizeChangedFiles(
  files: readonly EvidenceChangedFileInput[]
): EvidenceChangedFileInput[] {
  const merged = new Map<string, EvidenceChangedFileInput>()
  for (const file of files) {
    const normalizedPath = normalizePosixPath(file.path)
    if (!normalizedPath) {
      continue
    }
    const additions = Math.max(0, Math.floor(file.additions))
    const deletions = Math.max(0, Math.floor(file.deletions))
    const existing = merged.get(normalizedPath)
    if (!existing) {
      merged.set(normalizedPath, {
        path: normalizedPath,
        additions,
        deletions,
        ...(file.status ? { status: file.status } : {})
      })
    } else {
      merged.set(normalizedPath, {
        path: normalizedPath,
        additions: existing.additions + additions,
        deletions: existing.deletions + deletions,
        status:
          existing.status === 'deleted' || file.status === 'deleted'
            ? 'deleted'
            : (file.status ?? existing.status)
      })
    }
  }
  return [...merged.values()]
}

export function computeEvidenceChangeStats(
  files: readonly EvidenceChangedFileInput[]
): EvidenceChangeStats {
  const normalized = normalizeChangedFiles(files)
  let additions = 0
  let deletions = 0
  for (const file of normalized) {
    additions += file.additions
    deletions += file.deletions
  }
  return { filesChanged: normalized.length, additions, deletions }
}

export function computeEvidenceRiskSpotlight(
  files: readonly EvidenceChangedFileInput[]
): EvidenceRiskFile[] {
  const normalized = normalizeChangedFiles(files)
  const candidates: { file: EvidenceRiskFile; weight: number }[] = []

  for (const entry of normalized) {
    const reasons = classifyEvidenceRiskReasons(entry)
    if (reasons.length === 0) {
      continue
    }
    let weight = 0
    for (const reason of reasons) {
      weight += RISK_REASON_WEIGHTS[reason]
    }
    candidates.push({
      file: {
        path: entry.path,
        additions: entry.additions,
        deletions: entry.deletions,
        reasons
      },
      weight
    })
  }

  candidates.sort((left, right) => {
    if (right.weight !== left.weight) {
      return right.weight - left.weight
    }
    if (right.file.reasons.length !== left.file.reasons.length) {
      return right.file.reasons.length - left.file.reasons.length
    }
    const rightChurn = right.file.additions + right.file.deletions
    const leftChurn = left.file.additions + left.file.deletions
    if (rightChurn !== leftChurn) {
      return rightChurn - leftChurn
    }
    return compareLexical(left.file.path, right.file.path)
  })

  return candidates.slice(0, MAX_EVIDENCE_RISK_SPOTLIGHT).map((candidate) => candidate.file)
}

function parseStatusMapZ(
  nameStatusStdout: string
): Map<string, EvidenceChangedFileInput['status']> {
  const map = new Map<string, EvidenceChangedFileInput['status']>()
  const tokens = nameStatusStdout.split('\0')
  let index = 0
  while (index < tokens.length) {
    const code = tokens[index]
    if (!code) {
      index += 1
      continue
    }
    const kind = code[0]
    if (kind === 'R' || kind === 'C') {
      const nextPath = tokens[index + 2]
      if (nextPath) {
        map.set(normalizePosixPath(nextPath), 'renamed')
      }
      index += 3
      continue
    }
    const filePath = tokens[index + 1]
    if (filePath) {
      map.set(
        normalizePosixPath(filePath),
        kind === 'D' ? 'deleted' : kind === 'A' ? 'added' : 'modified'
      )
    }
    index += 2
  }
  return map
}

function parseCountToken(raw: string): number {
  if (raw === '-') {
    return 0
  }
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) && value > 0 ? value : 0
}

export function parseGitNumstatOutput(
  numstatStdout: string,
  nameStatusStdout = ''
): EvidenceChangedFileInput[] {
  const statusMap = nameStatusStdout.includes('\0')
    ? parseStatusMapZ(nameStatusStdout)
    : new Map<string, EvidenceChangedFileInput['status']>()
  const results: EvidenceChangedFileInput[] = []

  if (numstatStdout.includes('\0')) {
    const tokens = numstatStdout.split('\0')
    let index = 0
    while (index < tokens.length) {
      const entry = tokens[index]
      if (!entry) {
        index += 1
        continue
      }
      const parts = entry.split('\t')
      if (parts.length < 3) {
        index += 1
        continue
      }
      const additions = parseCountToken(parts[0]!)
      const deletions = parseCountToken(parts[1]!)
      const pathPart = parts.slice(2).join('\t')
      if (pathPart === '') {
        const newPath = normalizePosixPath(tokens[index + 2] ?? '')
        if (newPath) {
          results.push({
            path: newPath,
            additions,
            deletions,
            status: statusMap.get(newPath) ?? 'renamed'
          })
        }
        index += 3
        continue
      }
      const normalizedPath = normalizePosixPath(pathPart)
      if (normalizedPath) {
        results.push({
          path: normalizedPath,
          additions,
          deletions,
          status: statusMap.get(normalizedPath) ?? 'modified'
        })
      }
      index += 1
    }
    return normalizeChangedFiles(results)
  }

  for (const line of numstatStdout.split(/\r?\n/u)) {
    const parts = line.trim() ? line.split('\t') : []
    if (parts.length < 3) {
      continue
    }
    const normalizedPath = normalizePosixPath(parts.slice(2).join('\t'))
    if (normalizedPath) {
      results.push({
        path: normalizedPath,
        additions: parseCountToken(parts[0]!),
        deletions: parseCountToken(parts[1]!),
        status: statusMap.get(normalizedPath) ?? 'modified'
      })
    }
  }
  return normalizeChangedFiles(results)
}
