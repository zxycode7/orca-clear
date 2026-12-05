import { expect, it } from 'vitest'
import {
  botGroupMentions,
  projectChatMemberMention,
  projectChatPreviewText
} from './bot-group-mention-token'

it('shows the original name in previews while routing an escaped mention to the same renamed contact', () => {
  const original = { id: 'member(one)', name: 'A[lice]\\B' }
  const token = projectChatMemberMention(original)
  expect(projectChatPreviewText(`Hi ${token}!`)).toBe('Hi @A[lice]\\B!')
  expect(botGroupMentions(token, [{ ...original, name: 'Renamed' }], [])).toMatchObject([
    { addressedById: true, ids: ['member(one)'] }
  ])
})
