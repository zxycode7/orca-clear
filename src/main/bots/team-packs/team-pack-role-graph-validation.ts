import { readFile } from 'node:fs/promises'
import {
  TEAM_PACK_MANIFEST_FILE,
  findForbiddenMemoryKeys,
  type TeamPackRole
} from '../../../shared/bots/team-pack-schema'
import {
  OrcaDiagnosticError,
  type OrcaErrorCode
} from '../../../shared/errors/orca-diagnostic-error'
import {
  assertTeamPackContainedPath,
  parseSafeTeamPackYaml,
  scanTeamPackText
} from './team-pack-security-scan'

export type TeamPackValidationIssue = {
  code: OrcaErrorCode
  file: string
  line?: number
  message: string
}

export type LoadedTeamPackRole = {
  role: TeamPackRole
  soulMarkdown: string
}

export function pushTeamPackTextFindings(
  issues: TeamPackValidationIssue[],
  file: string,
  text: string
): void {
  for (const finding of scanTeamPackText(text)) {
    issues.push({
      code: finding.kind === 'personal-path' ? 'E_WORKSPACE_BOUNDARY' : 'E_AGENDA_INVALID',
      file,
      line: finding.line,
      message: `${finding.detail} (${file}:${finding.line})`
    })
  }
}

export function formatTeamPackZodIssue(
  file: string,
  error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }
): TeamPackValidationIssue {
  const first = error.issues[0]
  const path = first?.path.map(String).join('.')
  return {
    code: 'E_AGENDA_INVALID',
    file,
    message: path
      ? `${file}: ${path}: ${first?.message ?? 'invalid'}`
      : `${file}: ${first?.message ?? 'invalid schema'}`
  }
}

export async function readContainedTeamPackUtf8(
  packDir: string,
  relativePath: string,
  fieldName: string
): Promise<{ content: string; relativePath: string }> {
  const scoped = await assertTeamPackContainedPath(packDir, relativePath, fieldName)
  const content = await readFile(scoped.absolutePath, 'utf8')
  return { content, relativePath: scoped.relativePath }
}

function checkFrontmatterMemoryKeys(
  issues: TeamPackValidationIssue[],
  file: string,
  markdown: string
): void {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  if (lines[0]?.trimEnd() !== '---') {
    return
  }
  const endIndex = lines.findIndex((line, idx) => idx > 0 && line.trimEnd() === '---')
  if (endIndex === -1) {
    return
  }
  try {
    const frontmatter = parseSafeTeamPackYaml(lines.slice(1, endIndex).join('\n'), file)
    for (const keyPath of findForbiddenMemoryKeys(frontmatter)) {
      issues.push({
        code: 'E_AGENDA_INVALID',
        file,
        message: `Role frontmatter declares forbidden Bot memory key "${keyPath}".`
      })
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid YAML frontmatter.'
    issues.push({ code: 'E_AGENDA_INVALID', file, message })
  }
}

export function validateRoleReferencesAndCycles(
  roles: readonly TeamPackRole[],
  leadRole: string,
  issues: TeamPackValidationIssue[]
): void {
  const roleById = new Map<string, TeamPackRole>()
  for (const role of roles) {
    if (roleById.has(role.id)) {
      issues.push({
        code: 'E_AGENDA_INVALID',
        file: TEAM_PACK_MANIFEST_FILE,
        message: `Duplicate role id "${role.id}".`
      })
    } else {
      roleById.set(role.id, role)
    }
  }
  if (!roleById.has(leadRole)) {
    issues.push({
      code: 'E_AGENDA_INVALID',
      file: TEAM_PACK_MANIFEST_FILE,
      message: `leadRole "${leadRole}" does not match any declared role.`
    })
  }
  for (const role of roles) {
    const dep = role.preferDifferentProviderFrom
    if (!dep) {
      continue
    }
    if (dep === role.id) {
      issues.push({
        code: 'E_AGENDA_CYCLE',
        file: TEAM_PACK_MANIFEST_FILE,
        message: `Role "${role.id}" cannot set preferDifferentProviderFrom to itself.`
      })
    } else if (!roleById.has(dep)) {
      issues.push({
        code: 'E_AGENDA_INVALID',
        file: TEAM_PACK_MANIFEST_FILE,
        message: `Role "${role.id}" references unknown preferDifferentProviderFrom "${dep}".`
      })
    }
  }

  // 0 = unvisited, 1 = active DFS stack, 2 = visited
  const visitState = new Map<string, number>()
  for (const role of roles) {
    if (visitState.get(role.id) === 2) {
      continue
    }
    const chain: string[] = []
    let cursor: string | undefined = role.id
    while (cursor) {
      const state = visitState.get(cursor) ?? 0
      if (state === 1) {
        const start = chain.indexOf(cursor)
        const cyclePath = [...chain.slice(start), cursor].join(' -> ')
        issues.push({
          code: 'E_AGENDA_CYCLE',
          file: TEAM_PACK_MANIFEST_FILE,
          message: `Circular preferDifferentProviderFrom reference detected: ${cyclePath}.`
        })
        break
      }
      if (state === 2) {
        break
      }
      visitState.set(cursor, 1)
      chain.push(cursor)
      const next = roleById.get(cursor)?.preferDifferentProviderFrom
      cursor = next && next !== cursor && roleById.has(next) ? next : undefined
    }
    for (const id of chain) {
      visitState.set(id, 2)
    }
  }
}

export async function loadAndValidatePackRoles(
  packDir: string,
  roles: readonly TeamPackRole[],
  issues: TeamPackValidationIssue[]
): Promise<LoadedTeamPackRole[]> {
  const loaded: LoadedTeamPackRole[] = []
  for (const role of roles) {
    try {
      const { content, relativePath } = await readContainedTeamPackUtf8(
        packDir,
        role.file,
        `role "${role.id}" file`
      )
      if (!relativePath.toLowerCase().endsWith('.md')) {
        issues.push({
          code: 'E_AGENDA_INVALID',
          file: relativePath,
          message: `Role "${role.id}" file "${relativePath}" must be a Markdown (.md) document.`
        })
      }
      if (!content.trim()) {
        issues.push({
          code: 'E_AGENDA_INVALID',
          file: relativePath,
          message: `Role "${role.id}" file "${relativePath}" cannot be empty.`
        })
      }
      checkFrontmatterMemoryKeys(issues, relativePath, content)
      pushTeamPackTextFindings(issues, relativePath, content)
      loaded.push({ role, soulMarkdown: content })
    } catch (error) {
      const code = error instanceof OrcaDiagnosticError ? error.code : 'E_AGENDA_INVALID'
      const message =
        error instanceof OrcaDiagnosticError
          ? error.message
          : `Role "${role.id}" file "${role.file}" could not be read.`
      issues.push({ code, file: role.file, message })
    }
  }
  return loaded
}
