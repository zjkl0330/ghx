import { describe, expect, it } from 'vitest'
import { filterThreads, type NotificationThread } from '../notifications'

function t(id: string, reason: string, unread = true): NotificationThread {
  return {
    id,
    unread,
    reason: reason as NotificationThread['reason'],
    updated_at: '2026-12-01T00:00:00Z',
    subject: { title: id, type: 'Issue', url: null },
    repository: { full_name: 'a/b', name: 'b', owner: { login: 'a' } },
  }
}

const LIST = [
  t('m1', 'mention'),
  t('m2', 'team_mention'),
  t('r1', 'review_requested'),
  t('a1', 'assign', false),
  t('s1', 'subscribed'),
]

describe('filterThreads', () => {
  it('单个 reason 精确匹配', () => {
    expect(filterThreads(LIST, { reason: 'assign' }).map((x) => x.id)).toEqual(['a1'])
  })

  it('reasons 数组把 mention 与 team_mention 收进同一档', () => {
    expect(filterThreads(LIST, { reasons: ['mention', 'team_mention'] }).map((x) => x.id)).toEqual([
      'm1',
      'm2',
    ])
  })

  it('reasons 与未读条件叠加', () => {
    expect(
      filterThreads(LIST, { unreadOnly: true, reasons: ['mention', 'assign'] }).map((x) => x.id),
    ).toEqual(['m1'])
  })

  it('空数组等于不按原因筛，而不是筛掉全部', () => {
    expect(filterThreads(LIST, { reasons: [] })).toHaveLength(LIST.length)
  })

  it('不传条件原样返回', () => {
    expect(filterThreads(LIST)).toHaveLength(LIST.length)
  })
})
