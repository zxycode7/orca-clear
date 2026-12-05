import type { Bot } from '../bot-types'
type Named = Pick<Bot, 'id' | 'name'>

export type BotGroupMention = {
  start: number
  end: number
  /** Part of the address list the text opens with. */
  leading: boolean
  match: 'member' | 'everyone' | 'ambiguous' | 'none'
  addressedById?: true
  ids: readonly string[]
}

const EVERYONE = '@everyone'
const MENTION_START = /(^|[^\p{L}\p{N}_.@])@/gu
const MENTION_END = /^(?:$|[\s,:;!?)\uff0c\u3002\uff1b\uff1a\uff01\uff1f\u3001\uff09]|\.(?:\s|$))/u
const LEADING_GAP = /^[\s,:!?\uff0c\uff1a\uff01\uff1f\u3001]*$/u

const MEMBER_TOKEN_PATTERN = /@\[((?:\\.|[^\]\\\n])*)\]\(bot-member:([\w.!~%'-]+)\)/gu
const MEMBER_TOKEN = new RegExp(`^${MEMBER_TOKEN_PATTERN.source}`, 'u')

const encodedId = (id: string) => encodeURIComponent(id).replace(/\(/g, '%28').replace(/\)/g, '%29')

export function projectChatMemberMention(bot: Named): string {
  const label = bot.name.replace(/[\\[\]]/gu, '\\$&')
  const key = encodedId(bot.id)
  return `@[${label}](bot-member:${key})`
}

/** Every `@` in `text` that could address someone: the longest member name it spells, `@everyone`,
 *  or `none` with the unmatched `@word`. Send, draft and display all read mentions through this. */
export function botGroupMentions(
  text: string,
  members: readonly Named[],
  everyone: readonly string[],
  nameEnd = MENTION_END
): BotGroupMention[] {
  const mentions: BotGroupMention[] = []
  let leadingEnd: number | null = 0
  for (const found of text.matchAll(MENTION_START)) {
    const start = found.index + found[1].length
    // Matches never overlap: an `@` inside a name already matched is part of that name.
    if (start < (mentions.at(-1)?.end ?? 0)) {
      continue
    }
    const rest = text.slice(start)
    const leading: boolean = leadingEnd !== null && LEADING_GAP.test(text.slice(leadingEnd, start))
    const selected = MEMBER_TOKEN.exec(rest)
    if (selected) {
      const recipient = members.find((member) => encodedId(member.id) === selected[2])
      const end = start + selected[0].length
      mentions.push({
        start,
        end,
        leading,
        addressedById: true,
        match: recipient ? 'member' : 'none',
        ids: recipient ? [recipient.id] : []
      })
      leadingEnd = leading ? end : null
      continue
    }
    const named = members.filter(
      (bot) =>
        rest.slice(1, 1 + bot.name.length).toLocaleLowerCase() === bot.name.toLocaleLowerCase() &&
        nameEnd.test(rest.slice(1 + bot.name.length))
    )
    const longest = Math.max(0, ...named.map((bot) => bot.name.length))
    const best = named.filter((bot) => bot.name.length === longest)
    const broadcast = /^@everyone/iu.test(rest) && nameEnd.test(rest.slice(EVERYONE.length))
    // A member name spelled here (`Everyone Helper`) wins; one named exactly `Everyone` is ambiguous.
    const clash = broadcast && longest === EVERYONE.length - 1
    const mention: BotGroupMention =
      broadcast && best.length === 0
        ? { start, end: start + EVERYONE.length, leading, match: 'everyone', ids: everyone }
        : best.length > 0
          ? {
              start,
              end: start + 1 + longest,
              leading,
              match: best.length > 1 || clash ? 'ambiguous' : 'member',
              ids: best.map((bot) => bot.id)
            }
          : {
              start,
              // Up to the next `@`, so an unknown name never swallows a mention right after it.
              end: start + (/^@[^\s@]*/u.exec(rest)?.[0].length ?? 1),
              leading,
              match: 'none',
              ids: []
            }
    mentions.push(mention)
    leadingEnd = leading ? mention.end : null
  }
  return mentions
}

export function projectChatPreviewText(text: string): string {
  if (!text.includes('](bot-member:')) {
    return text
  }
  return text.replace(
    MEMBER_TOKEN_PATTERN,
    (_token, label: string) => `@${label.replace(/\\([\\[\]])/gu, '$1')}`
  )
}
