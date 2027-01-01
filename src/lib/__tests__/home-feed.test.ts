import { describe, expect, it } from 'vitest'
import { filterFeed, parseFeedEvents } from '../home-feed'

describe('Home feed', () => {
  it('解析推送/PR/Issue/发行版/Star 并按时间倒序', () => {
    const items = parseFeedEvents([
      { id: '1', type: 'PushEvent', created_at: '2026-01-01T00:00:00Z', repo: { name: 'a/b' }, actor: { login: 'u' }, payload: { size: 2, ref: 'refs/heads/main' } },
      { id: '2', type: 'ReleaseEvent', created_at: '2026-02-01T00:00:00Z', repo: { name: 'a/b' }, actor: { login: 'u' }, payload: { release: { tag_name: 'v1' } } },
      { id: '3', type: 'ForkEvent', created_at: '2026-03-01T00:00:00Z', repo: { name: 'a/b' } },
    ])
    expect(items.map((x) => x.id)).toEqual(['2', '1'])
    expect(items[0].text).toContain('v1')
    expect(filterFeed(items, 'push').map((x) => x.id)).toEqual(['1'])
  })
})
