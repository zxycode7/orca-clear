import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { BotGroupStore } from './bot-group-store'
import type { BotGroupMessage } from '../../shared/bots/bot-group'
import { ensureProjectChatHistory, readProjectChatHistory } from './project-chat-history-store'

it('keeps searchable replies in their room and removes withdrawn text atomically', () => {
  const db = new Database(':memory:')
  try {
    const store = new BotGroupStore(db)
    const post: Omit<BotGroupMessage, 'sequence'> = {
      id: 'p',
      groupId: 'a',
      taskId: 'a',
      text: '请查订单',
      author: { kind: 'owner' },
      createdAt: 10,
      turns: [
        {
          operationId: 'op',
          agent: 'codex',
          sessionId: 'session',
          avatar: null,
          botId: 'dev',
          botName: '工程师',
          reply: '修正订单号 order_id',
          replyAt: 15
        }
      ]
    }
    for (const id of ['a', 'b']) {
      db.prepare('INSERT INTO bot_groups (id,record) VALUES(?,?)').run(
        id,
        JSON.stringify({ projectId: 'proj' })
      )
    }
    const stored = store.append(post)
    ensureProjectChatHistory(db)
    const read = (group: string, query: string) =>
      readProjectChatHistory(db, group, undefined, { query }).entries.map((row) => row.id)
    expect(read('a', '订单号')).toEqual(['reply:op'])
    expect(read('a', '订单')).toEqual(['reply:op', 'p'])
    expect(read('a', 'order_id')).toEqual(['reply:op'])
    expect(read('b', '订单号')).toEqual([])
    expect(readProjectChatHistory(db, 'b', undefined, { messageId: 'reply:op' }).entries).toEqual(
      []
    )
    store.update({ ...stored, turns: stored.turns.map((turn) => ({ ...turn, revoked: true })) })
    expect(read('a', 'order_id')).toEqual(['reply:op'])
    store.update({ ...stored, turns: [] })
    expect(read('a', 'order_id')).toEqual([])
    expect(readProjectChatHistory(db, 'a', undefined, { messageId: 'reply:op' }).entries).toEqual(
      []
    )
    db.prepare('DELETE FROM bot_group_messages WHERE id=?').run('p')
    expect(read('a', '')).toEqual([])
  } finally {
    db.close()
  }
})
