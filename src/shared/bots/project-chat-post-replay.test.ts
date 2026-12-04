import { expect, it } from 'vitest'
import type { BotGroupMessage } from './bot-group'
import { reduceBotGroupTranscript, type BotGroupTranscript } from './bot-group-transcript'

it('accepts a new committed post at the visible revision and preserves a later canonical update on replay', () => {
  const room: BotGroupTranscript = {
    group: {
      id: 'room',
      projectId: 'project',
      name: 'Review',
      createdAt: 1,
      hostId: 'local',
      folder: 'room',
      folderWorkspaceId: 'home',
      members: [],
      replyMode: { kind: 'mentions' },
      revision: 2
    },
    messages: [],
    hasEarlier: false
  }
  const message: BotGroupMessage = {
    id: 'accepted',
    sequence: 4,
    groupId: 'room',
    taskId: 'room',
    author: { kind: 'owner' },
    text: 'Review this.',
    createdAt: 2,
    turns: []
  }
  expect(reduceBotGroupTranscript(room, { kind: 'posted', post: { revision: 1, message } })).toBe(
    room
  )
  const seen = reduceBotGroupTranscript(room, { kind: 'posted', post: { revision: 2, message } })
  expect(seen?.messages.map((post) => post.id)).toEqual(['accepted'])
  const changed = { ...room, messages: [{ ...message, text: 'Withdrawn' }] }
  expect(
    reduceBotGroupTranscript(changed, { kind: 'posted', post: { revision: 2, message } })
  ).toBe(changed)
})
