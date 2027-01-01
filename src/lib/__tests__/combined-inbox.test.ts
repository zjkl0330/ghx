import { describe, expect, it } from 'vitest'
import { combinedUnread, mergeInboxes, type AccountInboxResult } from '../combined-inbox'
import type { NotificationThread } from '../notifications'

function thread(id: string, updated_at: string, unread = true): NotificationThread {
  return {
    id,
    unread,
    reason: 'mention',
    updated_at,
    subject: { title: id, type: 'Issue', url: null },
    repository: null,
  }
}

describe('多账号合并收件箱', () => {
  it('按时间倒序合并，并携带账号信息', () => {
    const results: AccountInboxResult[] = [
      { accountId: 'a', label: '@a', items: [thread('old', '2026-01-01T00:00:00Z')] },
      { accountId: 'b', label: '@b', items: [thread('new', '2026-02-01T00:00:00Z', false)] },
    ]
    const { items, errors } = mergeInboxes(results)
    expect(errors).toHaveLength(0)
    expect(items.map((x) => x.thread.id)).toEqual(['new', 'old'])
    expect(items[0].accountId).toBe('b')
    expect(combinedUnread(items)).toBe(1)
  })

  it('单个账号失败不影响其它账号，并收集错误', () => {
    const { items, errors } = mergeInboxes([
      { accountId: 'a', label: '@a', error: '403' },
      { accountId: 'b', label: '@b', items: [thread('x', '2026-01-01T00:00:00Z')] },
    ])
    expect(items).toHaveLength(1)
    expect(errors).toEqual([{ accountId: 'a', label: '@a', error: '403' }])
  })
})
