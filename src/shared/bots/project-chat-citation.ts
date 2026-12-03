export const PROJECT_CHAT_CITATION_PREFIX = '#orca-message-'

export function projectChatCitationId(href: string): string | null {
  if (!href.startsWith(PROJECT_CHAT_CITATION_PREFIX)) {
    return null
  }
  try {
    const id = decodeURIComponent(href.slice(PROJECT_CHAT_CITATION_PREFIX.length))
    return id.length && id.length <= 1024 ? id : null
  } catch {
    return null
  }
}

export function projectChatCitation(label: string, id: string): string {
  return `[${label.replace(/[\\[\]]/gu, '\\$&')}](${PROJECT_CHAT_CITATION_PREFIX}${encodeURIComponent(id).replace(/\(/g, '%28').replace(/\)/g, '%29')})`
}
