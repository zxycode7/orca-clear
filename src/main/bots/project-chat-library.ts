import { BotTaskRunWorkspace } from '../../shared/bots/bot-task-workspace'
import { extractTerminalFileLinks } from '../../shared/terminal/links/terminal-links'
import type { Nodes } from 'mdast'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { unified } from 'unified'
import type Database from '../sqlite/sync-database'
import type {
  ProjectChatHistoryQuery,
  ProjectChatHistoryPage,
  ProjectChatResource
} from '../../shared/bots/project-chat-history'
import { routeNativeChatHref } from '../../shared/native-chat/file-access/native-chat-href-routing'
import { NATIVE_CHAT_QUOTED_FILE_REFERENCE } from '../../shared/native-chat/input/composer/agent-image-paste'

const parser = unified().use(remarkParse).use(remarkGfm)
const fileRef = new RegExp(
  `${NATIVE_CHAT_QUOTED_FILE_REFERENCE.source}|@(?:\\.{1,2}[/\\\\]|[/~]|[A-Za-z]:[/\\\\])[^\\s]+`,
  'g'
)

function caption(node: Nodes): string {
  if (node.type === 'text' || node.type === 'inlineCode') {
    return node.value
  }
  if ('children' in node) {
    return node.children.map(caption).join('')
  }
  return ''
}

function sharedResources(
  body: string,
  attachments: string[],
  commit: string | null,
  files: string[],
  subject?: string
): ProjectChatResource[] {
  const resources = new Map<string, ProjectChatResource>()
  const add = (item: ProjectChatResource) =>
    resources.set(
      JSON.stringify([
        item.kind,
        item.commit ?? null,
        item.target ?? null,
        item.target ? '' : item.label
      ]),
      item
    )
  for (const label of attachments) {
    add({ kind: 'file', label })
  }
  if (commit) {
    add({ kind: 'delivery', label: subject || commit.slice(0, 12), target: commit })
    for (const path of files) {
      add({ kind: 'file', label: path, target: path, commit })
    }
  }
  if (!/[\x5b<@:`]/u.test(body)) {
    return [...resources.values()]
  }
  const tree = parser.parse(body)
  const definitions = new Map<string, string>()
  const links: { label: string; url?: string; ref?: string }[] = []
  function visit(node: Nodes): void {
    if (node.type === 'definition') {
      definitions.set(node.identifier, node.url)
    } else if (
      node.type === 'link' ||
      node.type === 'image' ||
      node.type === 'linkReference' ||
      node.type === 'imageReference'
    ) {
      links.push({
        label: 'alt' in node ? (node.alt ?? '') : caption(node),
        ...('url' in node ? { url: node.url } : { ref: node.identifier })
      })
    } else if (node.type === 'inlineCode') {
      const ref = extractTerminalFileLinks(node.value, /^[a-z]:[/\\]|^\\\\/i.test(node.value)).find(
        (r) => r.startIndex === 0 && r.endIndex === node.value.length
      )
      if (ref) {
        links.push({ label: node.value, url: ref.pathText })
      }
    } else if (node.type === 'text') {
      if (node.value.includes('@')) {
        const plain = node.value.replaceAll('@', ' ')
        for (const ref of extractTerminalFileLinks(plain, /\\/.test(plain))) {
          if (node.value[ref.startIndex - 1] === '@') {
            links.push({ label: ref.displayText, url: ref.pathText })
          }
        }
      }
      for (const [match] of node.value.matchAll(fileRef)) {
        const value = match.slice(1).replace(/^(['"])(.*)\1$/u, '$2')
        links.push({ label: value, url: value })
      }
    } else if ('children' in node) {
      for (const child of node.children) {
        visit(child)
      }
    }
  }
  visit(tree)
  for (const link of links) {
    const target = link.url ?? definitions.get(link.ref ?? '')
    if (!target) {
      continue
    }
    const route = routeNativeChatHref(target)
    if (route.kind === 'none') {
      continue
    }
    add({ kind: route.kind === 'web' ? 'link' : 'file', label: link.label || target, target })
  }
  return [...resources.values()]
}

export function projectChatScanWindow(
  db: Database,
  groupId: string,
  threadId: string | undefined,
  before: number
) {
  const bounds = db
    .prepare(`SELECT min(seq) AS floor,count(*) AS n FROM (SELECT seq FROM project_chat_history
    WHERE group_id=? AND thread_id=? AND seq<? ORDER BY seq DESC LIMIT 200)`)
    .get(groupId, threadId ?? '', before)
  return { floor: Number(bounds?.floor ?? 0), hasOlder: Number(bounds?.n) === 200 }
}

export function readProjectChatLibrary(
  db: Database,
  groupId: string,
  threadId: string | undefined,
  query: ProjectChatHistoryQuery,
  trigram: boolean
): ProjectChatHistoryPage {
  const needle = (query.query ?? '').toLowerCase()
  const category = query.category ?? 'all'
  const before = query.before ?? Number.MAX_SAFE_INTEGER
  const scan = projectChatScanWindow(db, groupId, threadId, before)
  const indexed =
    category === 'message' && trigram && [...needle].length >= 3 && !needle.includes('\0')
  const textIndex = indexed
    ? 'AND h.seq IN (SELECT rowid FROM project_chat_fts WHERE project_chat_fts MATCH ? AND rowid>=? AND rowid<?)'
    : ''
  const receipts =
    category === 'delivery'
      ? "AND h.entry_id=h.post_id AND json_type(m.record,'$.deliveryCommit') IS 'text'"
      : ''
  const automated =
    "(h.author_id='owner' AND (json_type(m.record,'$.automationRun') IS 'object' OR json_type(m.record,'$.triggeredBy') IS 'object'))"
  const senderClause =
    query.senderKind === 'human'
      ? `AND h.author_id='owner' AND NOT ${automated}`
      : query.senderKind === 'bot'
        ? "AND h.author_id<>'owner'"
        : ''
  const rows = db
    .prepare(`SELECT h.seq,h.entry_id,h.post_id,h.author_id,h.author_name,h.at,h.body,h.attachments,${automated} AS automated,
      CASE WHEN h.post_id=h.entry_id THEN json_extract(m.record,'$.deliveryCommit') END AS sha,
      CASE WHEN h.entry_id=h.post_id THEN json_extract(m.record,'$.deliveryFiles') END AS files,
      CASE WHEN h.entry_id=h.post_id THEN json_extract(m.record,'$.deliverySubject') END AS subject,
      (SELECT json_extract(t.value,'$.workspace') FROM json_each(m.record,'$.turns') t
        WHERE 'reply:'||json_extract(t.value,'$.operationId')=h.entry_id LIMIT 1) AS workspace
    FROM project_chat_history h JOIN bot_group_messages m ON m.id=h.post_id AND m.group_id=h.group_id
    WHERE h.group_id=? AND h.thread_id=? AND h.seq<? AND h.seq>=? AND h.at BETWEEN ? AND ? AND (?='' OR h.author_id=?)
    ${senderClause} ${textIndex} ${receipts} AND NOT (h.entry_id=h.post_id AND coalesce(json_extract(m.record,'$.mentioned'),0)=1
      AND json_type(m.record,'$.parentOperationId') IS 'text')
      AND NOT (h.entry_id=h.post_id AND json_type(m.record,'$.answeredBy') IS 'object')
    ORDER BY h.seq DESC LIMIT 41`)
    .iterate(
      groupId,
      threadId ?? '',
      before,
      scan.floor,
      query.since ?? 0,
      query.until ?? Number.MAX_SAFE_INTEGER,
      query.author ?? '',
      query.author ?? '',
      ...(indexed ? [`"${needle.replaceAll('"', '""')}"`, scan.floor, before] : [])
    )
  const entries: ProjectChatHistoryPage['entries'] = []
  let nextBefore: number | null = scan.hasOlder ? scan.floor : null
  let last = 0
  let examined = 0
  for (const row of rows) {
    if (entries.length === 20 || examined === 40) {
      nextBefore = last
      break
    }
    examined++
    last = Number(row.seq)
    const body = String(row.body)
    const raw: unknown = JSON.parse(String(row.attachments))
    const attachments = Array.isArray(raw)
      ? raw.filter((n): n is string => typeof n === 'string')
      : []
    const commit = typeof row.sha === 'string' ? row.sha : null
    const files: unknown = typeof row.files === 'string' ? JSON.parse(row.files) : null
    const workspace =
      typeof row.workspace === 'string'
        ? BotTaskRunWorkspace.safeParse(JSON.parse(row.workspace))
        : null
    const resources =
      category === 'message'
        ? []
        : sharedResources(
            body,
            attachments,
            commit,
            Array.isArray(files) ? files.filter((v): v is string => typeof v === 'string') : [],
            typeof row.subject === 'string' ? row.subject : undefined
          )
    const index = needle ? body.toLowerCase().indexOf(needle) : 0
    const matches = resources.filter(
      (r) =>
        (category === 'all' || r.kind === category) &&
        (!needle ||
          r.label.toLowerCase().includes(needle) ||
          r.target?.toLowerCase().includes(needle))
    )
    if (category !== 'all' && category !== 'message' && !matches.length) {
      continue
    }
    if (category === 'message' && (commit || index < 0)) {
      continue
    }
    if (category === 'all' && index < 0 && !matches.length) {
      continue
    }
    const offset = Math.max(0, index - 65)
    const before = body.slice(0, offset)
    entries.push({
      id: String(row.entry_id),
      messageId: String(row.post_id),
      sequence: last,
      authorId: String(row.author_id),
      authorName: String(row.author_name),
      ...(typeof row.subject === 'string' && { deliverySubject: row.subject }),
      ...(row.automated === 1 && { automated: true as const }),
      createdAt: Number(row.at),
      text: body.slice(offset, offset + 320),
      length: [...body].length,
      offset: [...before].length,
      attachments,
      ...(workspace?.success && { workspace: workspace.data }),
      resources: category === 'message' ? [] : matches.slice(0, 129)
    })
  }
  return { entries, nextBefore }
}
