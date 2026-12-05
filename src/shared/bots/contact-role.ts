import { soulDescription, starterSoul } from '../bot-soul'

const heading = /^(?:\uFEFF)?(?:[ \t]*\r?\n)*#[ \t]+[^\r\n]*(?:\r?\n|$)/u
const section = /^(?:#{1,6}(?:\s|$)|[-*+>]\s|\d+[.)]\s|`{3}|~{3})/u

function intro(soul: string) {
  const titleEnd = heading.exec(soul)?.[0].length ?? 0
  const padding = /^(?:[ \t]*\r?\n)*/u.exec(soul.slice(titleEnd))?.[0].length ?? 0
  const start = titleEnd + padding
  const body = soul.slice(start)
  let end = start
  for (const line of body.split(/\r?\n/u)) {
    if (!line.trim() || section.test(line.trimStart())) {
      break
    }
    end += line.length
    const newline = soul.startsWith('\r\n', end) ? 2 : soul[end] === '\n' ? 1 : 0
    end += newline
  }
  while (end > start && (soul[end - 1] === '\n' || soul[end - 1] === '\r')) {
    end--
  }
  return { start, end }
}

export function readContactRole(soul: string): string {
  const { start, end } = intro(soul)
  return soulDescription(soul.slice(start, end))?.replace(/^\\(?=[#>*+~`\d-])/u, '') ?? ''
}

/** Keep advanced sections and the file's line endings when editing the contact card. */
export function writeContactRole(soul: string, name: string, role: string): string {
  const { start, end } = intro(soul)
  const line =
    role.trim().replace(/\s*\r?\n\s*/gu, ' ') || starterSoul(name).trimEnd().split('\n').at(-1)!
  const body = section.test(line) ? `\\${line}` : line
  if (end > start) {
    return soul.slice(0, start) + body + soul.slice(end)
  }
  const newline = soul.includes('\r\n') ? '\r\n' : '\n'
  const prefix = soul.slice(0, start)
  const gap =
    !prefix || prefix.endsWith(newline + newline)
      ? ''
      : prefix.endsWith(newline)
        ? newline
        : newline + newline
  const rest = soul.slice(start)
  return prefix + gap + body + newline + (rest ? newline + rest : '')
}
