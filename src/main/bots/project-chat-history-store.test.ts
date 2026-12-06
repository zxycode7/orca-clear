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

it('finds public attachments and authored resources in historical posts only within the requested room, author and content type', () => {
  const db = new Database(':memory:')
  try {
    const store = new BotGroupStore(db)
    for (const id of ['sales', 'other']) {
      db.prepare('INSERT INTO bot_groups (id,record) VALUES(?,?)').run(
        id,
        JSON.stringify({ projectId: 'project' })
      )
    }
    const owner = { kind: 'owner' } as const
    const author = { kind: 'bot', id: 'qa', name: 'QA' } as const
    const post = {
      id: 'before-index',
      groupId: 'sales',
      taskId: 'sales',
      author: owner,
      createdAt: 1,
      turns: [],
      text: 'Input',
      images: [{ name: 'orders.csv', path: 'local-ref', bytes: 50 }]
    }
    store.append(post)
    store.append({ ...post, id: 'unrelated', groupId: 'other', taskId: 'other' })
    store.append({ ...post, id: 'thread-only', threadId: 'thread' })
    store.append({
      ...post,
      id: 'bot-output',
      author,
      images: [],
      text: '[Report](./reports/summary.md) · https://example.org/results\n\n```md\n[hidden](./internal.txt)\n```'
    })
    store.append({
      ...post,
      id: 'handoff',
      author,
      images: [],
      text: '[Duplicate](./reports/summary.md)',
      mentioned: true,
      parentOperationId: 'op'
    })
    ensureProjectChatHistory(db)
    const search = (
      category: 'file' | 'link' | 'delivery',
      senderKind: 'human' | 'bot',
      query?: string
    ) =>
      readProjectChatHistory(db, 'sales', undefined, { category, senderKind, query }).entries.map(
        (e) => [e.id, e.resources]
      )
    expect(search('file', 'human', 'orders.csv')).toEqual([
      ['before-index', [{ kind: 'file', label: 'orders.csv' }]]
    ])
    expect(search('file', 'bot')).toEqual([
      ['bot-output', [{ kind: 'file', label: 'Report', target: './reports/summary.md' }]]
    ])
    expect(search('link', 'bot')).toEqual([
      [
        'bot-output',
        [
          {
            kind: 'link',
            label: 'https://example.org/results',
            target: 'https://example.org/results'
          }
        ]
      ]
    ])
    expect(search('file', 'human', 'Input')).toEqual([])
    expect(search('delivery', 'bot')).toEqual([])
  } finally {
    db.close()
  }
})
