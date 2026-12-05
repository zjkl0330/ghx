import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import { parsePatchNumbered } from '../pulls'
import {
  addReviewComment,
  commentAnchor,
  groupComments,
  listReviewComments,
  replyReviewComment,
  reviewCommentFailure,
  type ReviewComment,
} from '../review-comments'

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

describe('parsePatchNumbered', () => {
  it('上下文占两边、+ 只占新、- 只占旧', () => {
    const patch = ['@@ -1,3 +1,4 @@', ' ctx', '-old', '+new', '+extra', '\\ No newline'].join('\n')
    const lines = parsePatchNumbered(patch)
    expect(lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ['meta', null, null],
      ['ctx', 1, 1],
      ['del', 2, null],
      ['add', null, 2],
      ['add', null, 3],
      ['meta', null, null],
    ])
  })

  it('第二个 hunk 从自己的起始行重新数', () => {
    const patch = ['@@ -10,2 +10,2 @@', ' a', '+b', '@@ -40 +41 @@', '-c', ' d'].join('\n')
    const lines = parsePatchNumbered(patch)
    expect(lines.filter((l) => l.kind !== 'meta').map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
      ['ctx', 10, 10],
      ['add', null, 11],
      ['del', 40, null],
      ['ctx', 41, 41],
    ])
  })

  it('省略计数的 hunk 头（@@ -1 +1 @@）也能读', () => {
    const lines = parsePatchNumbered(['@@ -5 +7 @@', '-x', '+y'].join('\n'))
    expect(lines[1]).toMatchObject({ kind: 'del', oldLine: 5 })
    expect(lines[2]).toMatchObject({ kind: 'add', newLine: 7 })
  })

  it('空 patch 给空数组', () => {
    expect(parsePatchNumbered('')).toEqual([])
  })
})

describe('行内评论接口', () => {
  it('列表带 per_page 与排序，脏数据丢掉', async () => {
    const { client, calls } = spyClient([
      { id: 1, body: 'a', path: 'x.ts', created_at: '1' },
      { id: 2, path: 'x.ts', created_at: '2' },
      null,
    ])
    const out = await listReviewComments(client, 'o', 'r', 4)
    expect(calls[0].path).toBe('/repos/o/r/pulls/4/comments?per_page=100&sort=created&direction=asc')
    expect(out.map((c) => c.id)).toEqual([1])
  })

  it('发表时四个定位字段一个都不能少', async () => {
    const { client, calls } = spyClient({ id: 7 })
    await addReviewComment(client, 'o', 'r', 4, {
      body: '这里要改',
      commitId: 'abc123',
      path: 'src/a.ts',
      line: 12,
      side: 'RIGHT',
    })
    expect(calls[0].init?.method).toBe('POST')
    expect(calls[0].path).toBe('/repos/o/r/pulls/4/comments')
    expect(bodyOf(calls[0].init)).toEqual({
      body: '这里要改',
      commit_id: 'abc123',
      path: 'src/a.ts',
      line: 12,
      side: 'RIGHT',
    })
  })

  it('回复走 /replies 子路径，不再带行号', async () => {
    const { client, calls } = spyClient({ id: 8 })
    await replyReviewComment(client, 'o', 'r', 4, 99, '同意')
    expect(calls[0].path).toBe('/repos/o/r/pulls/4/comments/99/replies')
    expect(bodyOf(calls[0].init)).toEqual({ body: '同意' })
  })
})

const rc = (over: Partial<ReviewComment>): ReviewComment => ({
  id: 1,
  body: '',
  user: { login: 'a' },
  path: 'f.ts',
  commit_id: 'sha',
  created_at: '2026-01-01T00:00:00Z',
  ...over,
})

describe('评论定位', () => {
  it('line 为空时退回 original_line（过时评论不能消失）', () => {
    expect(commentAnchor(rc({ line: null, original_line: 22, side: 'RIGHT' }))).toEqual({
      path: 'f.ts',
      line: 22,
      side: 'RIGHT',
    })
  })

  it('side 缺省按 RIGHT 处理', () => {
    expect(commentAnchor(rc({ line: 5, side: null })).side).toBe('RIGHT')
  })
})

describe('评论线程分组', () => {
  it('回复挂到根上，回复的回复也归同一个根', () => {
    const g = groupComments([
      rc({ id: 1, created_at: '2026-01-01T00:00:00Z' }),
      rc({ id: 2, in_reply_to_id: 1, created_at: '2026-01-02T00:00:00Z' }),
      rc({ id: 3, in_reply_to_id: 2, created_at: '2026-01-03T00:00:00Z' }),
    ])
    expect(g).toHaveLength(1)
    expect(g[0].root.id).toBe(1)
    expect(g[0].replies.map((c) => c.id)).toEqual([2, 3])
  })

  it('父评论不在结果里时自己当根，不丢', () => {
    const g = groupComments([rc({ id: 5, in_reply_to_id: 404 })])
    expect(g).toHaveLength(1)
    expect(g[0].root.id).toBe(5)
  })

  it('乱序输入也按时间排', () => {
    const g = groupComments([
      rc({ id: 2, in_reply_to_id: 1, created_at: '2026-01-03T00:00:00Z' }),
      rc({ id: 1, created_at: '2026-01-01T00:00:00Z' }),
    ])
    expect(g[0].root.id).toBe(1)
    expect(g[0].replies.map((c) => c.id)).toEqual([2])
  })
})

describe('reviewCommentFailure', () => {
  it('422 分清「不在 diff 里」「行号无效」「草稿」', () => {
    expect(
      reviewCommentFailure(422, { message: 'Pull request review thread line must be part of the diff' }),
    ).toContain('改动范围内')
    expect(reviewCommentFailure(422, { message: 'Invalid line number' })).toContain('刷新')
    expect(reviewCommentFailure(422, { message: 'Draft pull requests cannot be reviewed' })).toContain('草稿')
  })

  it('403 / 404 各说各的', () => {
    expect(reviewCommentFailure(403)).toContain('权限')
    expect(reviewCommentFailure(404)).toContain('不存在')
  })
})
