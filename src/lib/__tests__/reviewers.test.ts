import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import {
  getRequestedReviewers,
  removeRequestedReviewers,
  requestReviewers,
  reviewedBy,
  reviewerCandidates,
  reviewerFailure,
} from '../reviewers'

function spyClient(data: unknown = {}) {
  const calls: { path: string; init?: RequestInit }[] = []
  const client = {
    request: async (path: string, init?: RequestInit) => {
      calls.push({ path, init })
      return { data, rate: null, scopes: [], link: null }
    },
  } as unknown as ApiClient
  return { client, calls }
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

describe('请求审核人', () => {
  it('读取时把 users 与 teams 分开，缺字段给空数组', async () => {
    const { client } = spyClient({ users: [{ login: 'a' }], teams: [{ name: 'T', slug: 't' }] })
    await expect(getRequestedReviewers(client, 'o', 'r', 3)).resolves.toEqual({
      users: [{ login: 'a' }],
      teams: [{ name: 'T', slug: 't' }],
    })

    const empty = spyClient({})
    await expect(getRequestedReviewers(empty.client, 'o', 'r', 3)).resolves.toEqual({
      users: [],
      teams: [],
    })
  })

  it('路径带仓库与编号，名字要转义', async () => {
    const { client, calls } = spyClient({ users: [], teams: [] })
    await getRequestedReviewers(client, 'a b', 'c/d', 9)
    expect(calls[0].path).toBe('/repos/a%20b/c%2Fd/pulls/9/requested_reviewers')
    expect(calls[0].init?.method).toBeUndefined()
  })

  it('添加时发 POST，reviewers 去空白；团队走 team_reviewers', async () => {
    const { client, calls } = spyClient({ users: [{ login: 'x' }], teams: [] })
    await requestReviewers(client, 'o', 'r', 5, { users: [' x ', '', 'y'], teams: [' core '] })
    expect(calls[0].init?.method).toBe('POST')
    expect(bodyOf(calls[0].init)).toEqual({ reviewers: ['x', 'y'], team_reviewers: ['core'] })
  })

  it('一个都没选时不发请求', async () => {
    const { client, calls } = spyClient()
    await requestReviewers(client, 'o', 'r', 5, { users: [], teams: [] })
    await requestReviewers(client, 'o', 'r', 5, { users: ['  '] })
    expect(calls).toHaveLength(0)
  })

  it('撤销走 DELETE，路径相同、body 也相同', async () => {
    const { client, calls } = spyClient()
    await removeRequestedReviewers(client, 'o', 'r', 5, { users: ['x'], teams: ['core'] })
    expect(calls[0].init?.method).toBe('DELETE')
    expect(bodyOf(calls[0].init)).toEqual({ reviewers: ['x'], team_reviewers: ['core'] })
  })

  it('撤销时没有任何人也不发请求', async () => {
    const { client, calls } = spyClient()
    await removeRequestedReviewers(client, 'o', 'r', 5, {})
    expect(calls).toHaveLength(0)
  })
})

describe('候选审核人', () => {
  const people = [
    { login: 'Zoe' },
    { login: 'amy' },
    { login: 'Bob' },
    { login: 'amy' },
    { login: '' },
  ]

  it('排掉作者、自己、已请求的人，并按名字排序', () => {
    const out = reviewerCandidates(people, { author: 'zoe', me: 'BOB', requested: [{ login: 'amy' }] })
    expect(out.map((u) => u.login)).toEqual([])
  })

  it('只排掉该排的，重复登录名只留一条', () => {
    const out = reviewerCandidates(people, { author: 'zoe' })
    expect(out.map((u) => u.login)).toEqual(['amy', 'Bob'])
  })

  it('没有作者与自己在列时也能用', () => {
    const out = reviewerCandidates([{ login: 'a' }, { login: 'A' }], {})
    expect(out.map((u) => u.login)).toEqual(['a'])
  })
})

describe('已审核的人', () => {
  it('同一人多次审核只留最新一次', () => {
    const out = reviewedBy([
      { user: { login: 'a' }, state: 'CHANGES_REQUESTED', submitted_at: '2026-01-01T00:00:00Z' },
      { user: { login: 'a' }, state: 'APPROVED', submitted_at: '2026-02-01T00:00:00Z' },
      { user: { login: 'b' }, state: 'COMMENTED', submitted_at: '2026-01-15T00:00:00Z' },
    ])
    expect(out).toEqual([
      { login: 'a', state: 'APPROVED', at: '2026-02-01T00:00:00Z' },
      { login: 'b', state: 'COMMENTED', at: '2026-01-15T00:00:00Z' },
    ])
  })

  it('没有用户名的记录直接跳过，不占位', () => {
    expect(reviewedBy([{ user: null, state: 'APPROVED' }])).toEqual([])
  })

  it('没有时间也能比较，不会抛错', () => {
    const out = reviewedBy([
      { user: { login: 'a' }, state: 'APPROVED', submitted_at: null },
      { user: { login: 'b' }, state: 'COMMENTED' },
    ])
    expect(out.map((x) => x.login).sort()).toEqual(['a', 'b'])
  })
})

describe('reviewerFailure', () => {
  it('422 分得清「不是协作者」和「不能请自己、作者」', () => {
    expect(
      reviewerFailure(422, { message: 'Reviews may only be requested from collaborators.' }),
    ).toContain('协作者')
    expect(
      reviewerFailure(422, { message: 'Review cannot be requested from pull request author.' }),
    ).toContain('作者')
    expect(
      reviewerFailure(422, { errors: [{ message: 'Cannot request a review from yourself' }] }),
    ).toContain('自己')
  })

  it('422 的未知原因带上原文，不吞掉', () => {
    expect(reviewerFailure(422, { message: 'Validation Failed' })).toBe('Validation Failed')
  })

  it('403 / 404 各说各的', () => {
    expect(reviewerFailure(403)).toContain('write')
    expect(reviewerFailure(404)).toContain('不存在')
  })

  it('没有任何信息时给出状态码', () => {
    expect(reviewerFailure(500)).toContain('500')
  })
})
