/**
 * PR 审核人（Requested reviewers）。
 *
 * 三个端点：
 * - `GET    /repos/{o}/{r}/pulls/{n}/requested_reviewers` 当前被请求的人与团队
 * - `POST   /repos/{o}/{r}/pulls/{n}/requested_reviewers` 添加（也用于「重新请求」）
 * - `DELETE /repos/{o}/{r}/pulls/{n}/requested_reviewers` 撤销
 *
 * 两个必须处理的点：
 *
 * 1. **重新请求就是再 POST 一次。** GitHub 没有单独的 re-request 端点，
 *    把已经 review 过的人重新放进 requested_reviewers 后，他会再收到一次通知。
 *    所以「重新请求」和「请求审核」在接口层是同一件事，差别只在界面文案。
 *
 * 2. **只能请求协作者。** 非协作者会 422（Reviews may only be requested from
 *    collaborators），但错误信息是英文且埋在 errors 里，不翻译等于让用户猜。
 *    另外作者本人和自己都不能被请求 —— 前者服务端会拒，后者审核自己的 PR 没意义。
 */

import type { ApiClient } from './api'
import type { IssueUser } from './issues'

export interface ReviewTeam {
  name: string
  slug: string
}

export interface ReviewerSet {
  users: IssueUser[]
  teams: ReviewTeam[]
}

const enc = encodeURIComponent

export async function getRequestedReviewers(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  fresh = false,
): Promise<ReviewerSet> {
  const { data } = await client.request<{ users?: IssueUser[]; teams?: ReviewTeam[] }>(
    `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/requested_reviewers`,
    {},
    { fresh },
  )
  return { users: data?.users ?? [], teams: data?.teams ?? [] }
}

/**
 * 添加审核人，或对已审核过的人重新请求。
 *
 * 空数组不发请求：GitHub 对 `{reviewers: []}` 返回 422，
 * 而界面在「没选人」时本来就不该点得动。
 */
export async function requestReviewers(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  input: { users?: string[]; teams?: string[] },
): Promise<ReviewerSet> {
  const users = (input.users ?? []).map((s) => s.trim()).filter(Boolean)
  const teams = (input.teams ?? []).map((s) => s.trim()).filter(Boolean)
  const body: Record<string, unknown> = {}
  if (users.length) body.reviewers = users
  if (teams.length) body.team_reviewers = teams
  if (!users.length && !teams.length) return { users: [], teams: [] }

  const { data } = await client.request<{ users?: IssueUser[]; teams?: ReviewTeam[] }>(
    `/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/requested_reviewers`,
    { method: 'POST', body: JSON.stringify(body) },
  )
  return { users: data?.users ?? [], teams: data?.teams ?? [] }
}

export async function removeRequestedReviewers(
  client: ApiClient,
  owner: string,
  repo: string,
  n: number,
  input: { users?: string[]; teams?: string[] },
): Promise<void> {
  const users = (input.users ?? []).map((s) => s.trim()).filter(Boolean)
  const teams = (input.teams ?? []).map((s) => s.trim()).filter(Boolean)
  const body: Record<string, unknown> = {}
  if (users.length) body.reviewers = users
  if (teams.length) body.team_reviewers = teams
  if (!users.length && !teams.length) return

  await client.request<null>(`/repos/${enc(owner)}/${enc(repo)}/pulls/${n}/requested_reviewers`, {
    method: 'DELETE',
    body: JSON.stringify(body),
  })
}

/**
 * 候选审核人：协作者列表减去「不能请的人」。
 *
 * 排除三类：
 * - PR 作者：服务端会 422；
 * - 自己：审核自己的 PR 没有意义（服务端同样拒）；
 * - 已经在请求列表里的：重复添加不会报错但会让界面看起来没生效。
 */
export function reviewerCandidates(
  collaborators: IssueUser[],
  opts: { author?: string | null; me?: string | null; requested?: IssueUser[] | null },
): IssueUser[] {
  const skip = new Set<string>()
  if (opts.author) skip.add(opts.author.toLowerCase())
  if (opts.me) skip.add(opts.me.toLowerCase())
  for (const u of opts.requested ?? []) skip.add(u.login.toLowerCase())

  const seen = new Set<string>()
  const out: IssueUser[] = []
  for (const u of collaborators) {
    const k = u.login.toLowerCase()
    if (!k || skip.has(k) || seen.has(k)) continue
    seen.add(k)
    out.push(u)
  }
  return out.sort((a, b) => a.login.localeCompare(b.login))
}

/**
 * 已经投过票的人，去重后按最近一次审核排序 —— 界面用这个列表提供「重新请求」。
 * 同一人可能投过多次（改了意见），只留最新那条的状态。
 */
export function reviewedBy(
  reviews: { user: IssueUser | null; state: string; submitted_at?: string | null }[],
): { login: string; state: string; at: string | null }[] {
  const map = new Map<string, { login: string; state: string; at: string | null }>()
  for (const r of reviews) {
    const login = r.user?.login
    if (!login) continue
    const prev = map.get(login)
    const at = r.submitted_at ?? null
    if (!prev || (at ?? '') >= (prev.at ?? '')) {
      map.set(login, { login, state: r.state, at })
    }
  }
  return [...map.values()].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
}

/** 审核人接口的错误文案。422 绝大多数是「不是协作者」 */
export function reviewerFailure(status: number, body?: unknown): string {
  const b = (body ?? {}) as { message?: string; errors?: { message?: string }[] }
  const msg = b.message ?? ''
  const detail = (b.errors ?? []).map((e) => e.message ?? '').join(' ')
  const all = `${msg} ${detail}`
  if (status === 422) {
    if (/collaborator/i.test(all)) return '只能请求仓库协作者，先把对方加为协作者'
    if (/review your own pull request|from yourself/i.test(all)) return '不能请求自己审核自己的 PR'
    if (/author/i.test(all)) return '不能请求 PR 作者审核'
    return msg || 'GitHub 拒绝了这次请求，检查用户名是否正确'
  }
  if (status === 403) return '没有权限管理审核人，需要 write 权限'
  if (status === 404) return 'PR 或用户不存在'
  return msg || `操作失败（${status}）`
}
