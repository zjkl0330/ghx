/**
 * 提交评论（Commit comments）。
 *
 * 端点在 `/repos/{o}/{r}/commits/{sha}/comments`，与 Issue 评论完全分开：
 * issue 评论挂在编号上，这里挂在 sha 上，列表接口也不会互相返回。
 *
 * 一个容易误判的点：提交评论可以挂在某一行上（`path` + `position`），
 * 但网页端发的「整条提交评论」这两项是空的。本模块只做整条评论，
 * 行级评论属于 review comment，不在这个列表里。
 */

import type { ApiClient } from './api'
import type { IssueUser } from './issues'

export interface CommitComment {
  id: number
  body: string
  user: IssueUser | null
  created_at: string
  updated_at?: string | null
  /** 行级评论才有；整条提交评论为 null */
  path?: string | null
  line?: number | null
  html_url?: string
}

const enc = encodeURIComponent

export async function listCommitComments(
  client: ApiClient,
  owner: string,
  repo: string,
  sha: string,
  fresh = false,
): Promise<CommitComment[]> {
  const { data } = await client.request<CommitComment[]>(
    `/repos/${enc(owner)}/${enc(repo)}/commits/${enc(sha)}/comments?per_page=100`,
    {},
    { fresh },
  )
  return (data ?? []).filter((c): c is CommitComment => !!c && typeof c.body === 'string')
}

export async function addCommitComment(
  client: ApiClient,
  owner: string,
  repo: string,
  sha: string,
  body: string,
): Promise<CommitComment> {
  const { data } = await client.request<CommitComment>(
    `/repos/${enc(owner)}/${enc(repo)}/commits/${enc(sha)}/comments`,
    { method: 'POST', body: JSON.stringify({ body }) },
  )
  return data
}

/**
 * 提交评论的错误文案。
 *
 * 这里最常见的失败不是 404，而是 403：提交评论要求对仓库有 read 权限并已登录，
 * 匿名或只读令牌在公开仓库上也会被拒。直接说「没有权限」比「请求失败」有用。
 */
export function commitCommentFailure(status: number, body?: unknown): string {
  const msg = ((body ?? {}) as { message?: string }).message ?? ''
  if (status === 422) return '评论内容不能为空，或这条提交已不存在'
  if (status === 403) return '没有评论权限：提交评论需要登录且令牌对仓库可读'
  if (status === 404) return '提交不存在，可能已被 force push 覆盖'
  return msg || `操作失败（${status}）`
}
