/**
 * PR 行内评论（Review comments）。
 *
 * 与 Issue 评论的区别：
 * - 挂的是**文件 + 行号**，不是 PR 编号；
 * - 端点独立：`/pulls/{n}/comments`，回复用 `/pulls/{n}/comments/{id}/replies`；
 * - 提交时必须带 `commit_id`（head sha）。不带会挂到默认分支的最新提交上，
 *   等 PR 更新后评论就「定位不到」了。
 *
 * 三个坑：
 * 1. `line` 是**新文件**里的行号（side=RIGHT）或**旧文件**里的行号（side=LEFT）。
 *    删除行只能用 LEFT + 旧行号，拿新行号去评论删除行会 422。
 * 2. 已经过时的评论 `line` 会是 null，位置在 `original_line` 里。
 * 3. `line` 必须落在本次 diff 的 hunk 内。对未改动的行发评论，GitHub 会 422
 *    「Pull request review thread line must be part of the diff」。
 */

import type { ApiClient } from './api'
import type { IssueUser } from './issues'

export interface ReviewComment {
  id: number
  body: string
  user: IssueUser | null
  path: string
  /** 当前行号；评论过时后为 null */
  line?: number | null
  /** 评论发表时的行号，永远有值 */
  original_line?: number | null
  side?: 'LEFT' | 'RIGHT' | null
  start_line?: number | null
  commit_id: string
  created_at: string
  in_reply_to_id?: number | null
  pull_request_review_id?: number | null
}

const enc = encodeURIComponent

export async function listReviewComments(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  fresh = false,
): Promise<ReviewComment[]> {
  const { data } = await client.request<ReviewComment[]>(
    `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/comments?per_page=100&sort=created&direction=asc`,
    {},
    { fresh },
  )
  return (data ?? []).filter((c): c is ReviewComment => !!c && typeof c.body === 'string')
}

export async function addReviewComment(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  input: { body: string; commitId: string; path: string; line: number; side: 'LEFT' | 'RIGHT' },
): Promise<ReviewComment> {
  const { data } = await client.request<ReviewComment>(
    `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/comments`,
    {
      method: 'POST',
      body: JSON.stringify({
        body: input.body,
        commit_id: input.commitId,
        path: input.path,
        line: input.line,
        side: input.side,
      }),
    },
  )
  return data
}

export async function replyReviewComment(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  commentId: number,
  body: string,
): Promise<ReviewComment> {
  const { data } = await client.request<ReviewComment>(
    `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/comments/${commentId}/replies`,
    { method: 'POST', body: JSON.stringify({ body }) },
  )
  return data
}

/**
 * 评论定位键：path + 行号 + 侧。
 *
 * 过时评论用 original_line 兜底 —— 否则 PR 一更新，旧评论就在界面上消失，
 * 而服务端其实还留着。
 */
export function commentAnchor(c: ReviewComment): { path: string; line: number | null; side: 'LEFT' | 'RIGHT' } {
  return {
    path: c.path,
    line: c.line ?? c.original_line ?? null,
    side: c.side ?? 'RIGHT',
  }
}

/**
 * 把评论按「根评论」分组：`in_reply_to_id` 指向根的一律挂到根下面。
 * 顺序按创建时间，保证对话读起来是顺的。
 */
export function groupComments(comments: ReviewComment[]): { root: ReviewComment; replies: ReviewComment[] }[] {
  const byId = new Map<number, ReviewComment>()
  for (const c of comments) byId.set(c.id, c)

  const sorted = [...comments].sort((a, b) => a.created_at.localeCompare(b.created_at))
  const groups = new Map<number, { root: ReviewComment; replies: ReviewComment[] }>()

  // 先认根：没有父、或父不在本次结果里的，都算根
  for (const c of sorted) {
    if (!c.in_reply_to_id || !byId.has(c.in_reply_to_id)) {
      groups.set(c.id, { root: c, replies: [] })
    }
  }
  // 再把回复挂到根上；回复的回复也归到同一个根，避免无限缩进
  for (const c of sorted) {
    if (c.in_reply_to_id && byId.has(c.in_reply_to_id)) {
      groups.get(rootOf(c, byId))?.replies.push(c)
    }
  }
  return [...groups.values()]
}

function rootOf(c: ReviewComment, byId: Map<number, ReviewComment>): number {
  let cur = c
  const seen = new Set<number>()
  while (cur.in_reply_to_id && byId.has(cur.in_reply_to_id) && !seen.has(cur.id)) {
    seen.add(cur.id)
    cur = byId.get(cur.in_reply_to_id)!
  }
  return cur.id
}

/** 行内评论的错误文案。422 里最常见的是「行不在 diff 里」 */
export function reviewCommentFailure(status: number, body?: unknown): string {
  const b = (body ?? {}) as { message?: string; errors?: { message?: string }[] }
  const msg = b.message ?? ''
  const detail = (b.errors ?? []).map((e) => e.message ?? '').join(' ')
  const all = `${msg} ${detail}`
  if (status === 422) {
    if (/must be part of the diff|line must be part/i.test(all)) {
      return '这一行不在本次改动范围内，只能在 diff 的行上评论'
    }
    if (/invalid line|line/i.test(all)) return '行号无效，可能文件变了，刷新后再试'
    if (/not a draft|draft/i.test(all)) return '草稿 PR 不能发表行内评论'
    return msg || 'GitHub 拒绝了这条评论'
  }
  if (status === 403) return '没有评论权限：PR 行内评论需要对该仓库可读并已登录'
  if (status === 404) return 'PR 或评论不存在'
  return msg || `操作失败（${status}）`
}
