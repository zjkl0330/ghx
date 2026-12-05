import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import { addCommitComment, commitCommentFailure, listCommitComments } from '../commit-comments'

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

describe('提交评论列表', () => {
  it('按 sha 拉，带 per_page=100', async () => {
    const { client, calls } = spyClient([{ id: 1, body: 'hi', user: { login: 'a' }, created_at: '' }])
    const out = await listCommitComments(client, 'o', 'r', 'abc123')
    expect(calls[0].path).toBe('/repos/o/r/commits/abc123/comments?per_page=100')
    expect(out).toHaveLength(1)
  })

  it('sha 与仓库名都转义', async () => {
    const { client, calls } = spyClient([])
    await listCommitComments(client, 'a b', 'c/d', 'fe/12')
    expect(calls[0].path).toBe('/repos/a%20b/c%2Fd/commits/fe%2F12/comments?per_page=100')
  })

  it('脏数据（没有 body）直接丢掉，不让渲染层炸', async () => {
    const { client } = spyClient([{ id: 1 }, { id: 2, body: 'ok' }, null])
    const out = await listCommitComments(client, 'o', 'r', 'x')
    expect(out.map((c) => c.id)).toEqual([2])
  })

  it('null 结果给空数组', async () => {
    const { client } = spyClient(null)
    await expect(listCommitComments(client, 'o', 'r', 'x')).resolves.toEqual([])
  })
})

describe('发表提交评论', () => {
  it('发 POST，body 只有 body 字段', async () => {
    const { client, calls } = spyClient({ id: 9, body: 'hello' })
    const out = await addCommitComment(client, 'o', 'r', 'abc', 'hello')
    expect(calls[0].path).toBe('/repos/o/r/commits/abc/comments')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ body: 'hello' })
    expect(out.id).toBe(9)
  })
})

describe('commitCommentFailure', () => {
  it('422 / 403 / 404 各说各的', () => {
    expect(commitCommentFailure(422)).toContain('不能为空')
    expect(commitCommentFailure(403)).toContain('权限')
    expect(commitCommentFailure(404)).toContain('force push')
  })

  it('其余带上原始 message', () => {
    expect(commitCommentFailure(500, { message: 'boom' })).toBe('boom')
    expect(commitCommentFailure(500)).toContain('500')
  })
})
