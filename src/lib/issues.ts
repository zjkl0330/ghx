/**
 * Issues。
 *
 * 一个必须记住的坑：`GET /repos/{o}/{r}/issues` **会把 PR 也返回**。
 * 网页端靠过滤器区分，这里统一用 `isPull()` 过滤掉，否则 Issue 列表里
 * 会莫名其妙混进一堆 pull request。
 *
 * 另一个坑：`PUT /issues/{n}/labels` 是**整体替换**，不是追加。
 * 想把某个标签加上，必须把旧的也一起提交，否则其余标签会被清空。
 */

import type { ApiClient } from './api'
import { pageFromLink } from './paging'
import { normalizeTimeline, type TimelineItem, type TimelineRaw } from './timeline'

export type IssueState = 'open' | 'closed'
export type IssueStateReason = 'completed' | 'not_planned' | 'reopened' | null

export interface IssueUser {
  login: string
  avatar_url?: string
}

export interface IssueLabel {
  id?: number
  name: string
  color: string
  description?: string | null
}

export interface Issue {
  number: number
  title: string
  state: IssueState
  state_reason?: IssueStateReason
  body: string | null
  user: IssueUser | null
  labels: IssueLabel[]
  assignees: IssueUser[] | null
  /** 里程碑。列表接口会带上，高级筛选与详情页都要用 */
  milestone?: { number: number; title: string; state?: 'open' | 'closed' } | null
  comments: number
  created_at: string
  updated_at: string
  closed_at: string | null
  locked?: boolean
  html_url?: string
  /** 只有 PR 才有这个字段 —— 判重的唯一可靠依据 */
  pull_request?: { url?: string; merged_at?: string | null }
}

export interface IssueComment {
  id: number
  body: string | null
  user: IssueUser | null
  created_at: string
  updated_at: string
}

/** 列表里混进来的 PR 要剔掉 */
export function isPull(item: Issue): boolean {
  return !!item.pull_request
}

/** 只要 issue，不要 PR */
export function onlyIssues(items: Issue[]): Issue[] {
  return items.filter((i) => !isPull(i))
}

/** 状态下拉的中文说明。closed 的 reason 决定是「已完成」还是「未计划」 */
export function issueStateText(state: IssueState, reason?: IssueStateReason): string {
  if (state === 'open') return '开启中'
  if (reason === 'not_planned') return '未计划'
  if (reason === 'completed') return '已完成'
  return '已关闭'
}

/** 标签底色上的文字该黑还是白：按感知亮度算，别在黄标签上用白字 */
export function labelTextColor(hex: string): string {
  const raw = (hex ?? '').replace('#', '')
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((c) => c + c)
          .join('')
      : raw.padEnd(6, '0').slice(0, 6)
  const r = parseInt(full.slice(0, 2), 16)
  const g = parseInt(full.slice(2, 4), 16)
  const b = parseInt(full.slice(4, 6), 16)
  if ([r, g, b].some((n) => Number.isNaN(n))) return '#ffffff'
  const lum = 0.299 * r + 0.587 * g + 0.114 * b
  return lum > 150 ? '#0d1117' : '#ffffff'
}

/** 补 # ，GitHub 返回的是不带 # 的六位 */
export function labelColorCss(hex: string): string {
  const raw = (hex ?? '').replace('#', '')
  return /^[0-9a-f]{3,6}$/i.test(raw) ? `#${raw}` : '#8b949e'
}

/** 关键词过滤：标题 + 正文 + 编号 + 标签名 */
export function filterIssues(items: Issue[], query: string, label?: string): Issue[] {
  const q = query.trim().toLowerCase()
  return items.filter((i) => {
    if (label && !i.labels.some((l) => l.name === label)) return false
    if (!q) return true
    if (String(i.number) === q) return true
    if (i.title.toLowerCase().includes(q)) return true
    if ((i.body ?? '').toLowerCase().includes(q)) return true
    return i.labels.some((l) => l.name.toLowerCase().includes(q))
  })
}

/** 统计每种标签出现次数，用于筛选条只显示真的有的标签 */
export function labelCounts(items: Issue[]): { name: string; color: string; count: number }[] {
  const map = new Map<string, { name: string; color: string; count: number }>()
  for (const i of items) {
    for (const l of i.labels) {
      const hit = map.get(l.name)
      if (hit) hit.count += 1
      else map.set(l.name, { name: l.name, color: l.color, count: 1 })
    }
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
}

/* ---------------- 网络 ---------------- */

const enc = (s: string) => encodeURIComponent(s)

export async function listIssues(
  client: ApiClient,
  owner: string,
  repo: string,
  opts: {
    state?: 'open' | 'closed' | 'all'
    page?: number
    perPage?: number
    fresh?: boolean
    /** 高级筛选拼出来的参数（labels / assignee / creator / milestone / since） */
    extra?: Record<string, string>
  } = {},
): Promise<{ items: Issue[]; openCount: number }> {
  const query = new URLSearchParams({
    state: opts.state ?? 'open',
    per_page: String(opts.perPage ?? 40),
    page: String(opts.page ?? 1),
    sort: 'updated',
    direction: 'desc',
  })
  // 只写非空值：GitHub 把空串当「筛出该字段为空」，不是「不过滤」
  for (const [k, v] of Object.entries(opts.extra ?? {})) {
    if (v) query.set(k, v)
  }
  const { data } = await client.request<Issue[]>(
    `/repos/${enc(owner)}/${enc(repo)}/issues?${query.toString()}`,
    {},
    { fresh: opts.fresh },
  )
  const all = data ?? []
  // 本页可能有 PR，过滤后条数会变少，这是正常的，不要拿它当「到底了」的依据
  return { items: onlyIssues(all), openCount: onlyIssues(all).filter((i) => i.state === 'open').length }
}

export async function getIssue(client: ApiClient, owner: string, repo: string, number: number, fresh = false) {
  const { data } = await client.request<Issue>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}`,
    {},
    { fresh },
  )
  return data
}

/**
 * 动态（timeline）。`comments` 与 `committed` 这类已经在别处呈现的事件
 * 会在 `normalizeTimeline` 里被丢掉，这里只管取。
 *
 * 注意：`Accept` 用的是默认的 `application/vnd.github+json` —— 这个端点
 * 早已转正，不需要再带 `mockingbird-preview`。
 */
export async function listTimeline(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  fresh = false,
): Promise<TimelineItem[]> {
  const { data } = await client.request<TimelineRaw[]>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}/timeline?per_page=100`,
    {},
    { fresh },
  )
  return normalizeTimeline(data ?? [])
}

/** 一页评论的读取结果。分页信息一律从 Link 头推，读不到就按条数推断。 */
export interface CommentPage {
  items: IssueComment[]
  /** 实际取到的是第几页 */
  page: number
  /** 最后一页页码；单页时等于 1 */
  last: number
  /** 这一页之前还有没有更早的 */
  hasOlder: boolean
}

/**
 * 按页取评论。
 *
 * 注意 GitHub 的评论默认**按时间升序**返回：第 1 页是最早的 100 条，
 * 不是最新的。所以「首屏要看到最新讨论」不能直接取第 1 页 ——
 * 见下面的 listLatestComments。
 */
export async function listCommentPage(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  page = 1,
  fresh = false,
): Promise<CommentPage> {
  const perPage = 100
  const { data, link } = await client.request<IssueComment[]>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}/comments?per_page=${perPage}&page=${page}`,
    {},
    { fresh },
  )
  const items = data ?? []
  // Link 头被 CDN 吞掉时（WebView 里常见）用「满页即还有下一页」兜底
  const last = pageFromLink(link?.last ?? null) ?? (items.length >= perPage ? page + 1 : page)
  return { items, page, last, hasOlder: page > 1 }
}

/**
 * 首屏评论：直接取**最后一页**。
 *
 * 长 Issue 有几百条评论，用户打开时想看到的是最近的讨论，不是三年前的
 * 第一条。代价是最多少量一次请求（单页时只有一次）：先取第 1 页只为
 * 拿到 last，再取 last。`Link` 读不到时退化成「只有这一页」。
 */
export async function listLatestComments(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  fresh = false,
): Promise<CommentPage> {
  const first = await listCommentPage(client, owner, repo, number, 1, fresh)
  if (first.last <= 1) return { ...first, hasOlder: false }
  const latest = await listCommentPage(client, owner, repo, number, first.last, fresh)
  return { ...latest, hasOlder: latest.page > 1 }
}

export async function addComment(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  body: string,
) {
  const { data } = await client.request<IssueComment>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}/comments`,
    { method: 'POST', body: JSON.stringify({ body }) },
  )
  return data
}

export async function createIssue(
  client: ApiClient,
  owner: string,
  repo: string,
  input: { title: string; body?: string; labels?: string[] },
) {
  const { data } = await client.request<Issue>(`/repos/${enc(owner)}/${enc(repo)}/issues`, {
    method: 'POST',
    body: JSON.stringify({
      title: input.title,
      body: input.body ?? '',
      ...(input.labels && input.labels.length > 0 ? { labels: input.labels } : {}),
    }),
  })
  return data
}

/**
 * 改 Issue。只传变化过的字段 —— 传了 labels 就是整体替换，
 * 传了 assignees 会整体覆盖，所以调用方要自己保证传的是完整集合。
 */
export async function updateIssue(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  patch: {
    title?: string
    body?: string
    state?: IssueState
    state_reason?: 'completed' | 'not_planned' | 'reopened'
    labels?: string[]
    assignees?: string[]
  },
) {
  const { data } = await client.request<Issue>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}`,
    { method: 'PATCH', body: JSON.stringify(patch) },
  )
  return data
}

/** 仓库里定义过的标签，供选择器列出 */
export async function listLabels(client: ApiClient, owner: string, repo: string, fresh = false) {
  const { data } = await client.request<IssueLabel[]>(
    `/repos/${enc(owner)}/${enc(repo)}/labels?per_page=100`,
    {},
    { fresh },
  )
  return data ?? []
}

/** 整体替换标签，调用方必须传完整的标签集合 */
export async function setIssueLabels(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  labels: string[],
) {
  const { data } = await client.request<IssueLabel[]>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${number}/labels`,
    { method: 'PUT', body: JSON.stringify({ labels }) },
  )
  return data ?? []
}

/**
 * 设置指派人为「这一份名单」，不是追加。
 *
 * 用 `PATCH /issues/{n}` 整体替换；`POST /issues/{n}/assignees` 只加不减，
 * 界面上勾选框表达的是「最终是谁」，整体替换才是对的意思。
 * 无 push 权限时 GitHub 会静默忽略，只能按返回值判断。
 */
export async function setAssignees(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  assignees: string[],
) {
  const { data } = await client.request<Issue>(`/repos/${enc(owner)}/${enc(repo)}/issues/${number}`, {
    method: 'PATCH',
    body: JSON.stringify({ assignees }),
  })
  return data
}

/** 锁定对话，防止无关讨论 */
export async function setLocked(
  client: ApiClient,
  owner: string,
  repo: string,
  number: number,
  locked: boolean,
  reason?: 'off-topic' | 'too heated' | 'resolved' | 'spam',
) {
  const path = `/repos/${enc(owner)}/${enc(repo)}/issues/${number}/lock`
  if (!locked) {
    await client.request<null>(path, { method: 'DELETE' })
    return
  }
  await client.request<null>(path, {
    method: 'PUT',
    body: JSON.stringify(reason ? { lock_reason: reason } : {}),
  })
}

/**
 * 标签的增、改、删。
 *
 * 三个必须处理的点：
 * 1. 颜色只认 6 位 hex。传 `#d73a4a` 或 `d73a4a` 都收，但 3 位简写会 422 ——
 *    界面统一 normalize 成不带 `#` 的小写六位再发。
 * 2. 改名走 PATCH 的 `new_name`，GitHub 会同步到所有 issue；这不是「新建一个再删旧的」，
 *    旧名字改完就不存在了，界面必须说明。
 * 3. 删除会把标签从所有 issue 上摘掉且不可撤销，所以调用方要二次确认。
 */
export interface LabelInput {
  name: string
  color: string
  description?: string | null
}

export async function createLabel(
  client: ApiClient,
  owner: string,
  repo: string,
  input: LabelInput,
) {
  const desc = input.description?.trim()
  const { data } = await client.request<IssueLabel>(`/repos/${enc(owner)}/${enc(repo)}/labels`, {
    method: 'POST',
    body: JSON.stringify({
      name: input.name.trim(),
      color: input.color,
      ...(desc ? { description: desc } : {}),
    }),
  })
  return data
}

/**
 * 改标签。`patch.name` 是**新名字**，对应 API 的 `new_name`。
 *
 * `description` 传空串是「清空描述」，传 undefined 是不动 —— 两者必须能分开，
 * 否则用户无法把已有描述删掉。
 */
export async function updateLabel(
  client: ApiClient,
  owner: string,
  repo: string,
  name: string,
  patch: { name?: string; color?: string; description?: string | null },
) {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined && patch.name.trim()) body.new_name = patch.name.trim()
  if (patch.color !== undefined) body.color = patch.color
  if (patch.description !== undefined) body.description = patch.description ?? ''

  const { data } = await client.request<IssueLabel>(
    `/repos/${enc(owner)}/${enc(repo)}/labels/${enc(name)}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  )
  return data
}

export async function deleteLabel(client: ApiClient, owner: string, repo: string, name: string) {
  await client.request<null>(`/repos/${enc(owner)}/${enc(repo)}/labels/${enc(name)}`, {
    method: 'DELETE',
  })
}

/**
 * 颜色归一化：去 `#`、转小写、3 位简写展开成 6 位。
 * 不合格返回 null，交给界面提示，而不是发出去等 422。
 */
export function normalizeColor(raw: string): string | null {
  const s = (raw ?? '').trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) {
    return s
      .split('')
      .map((c) => c + c)
      .join('')
  }
  return /^[0-9a-f]{6}$/.test(s) ? s : null
}

/**
 * 标签接口的错误文案。
 *
 * 422 有两种完全不同的原因：重名（already_exists）和颜色格式不对。
 * 统一说「参数错误」等于让用户猜哪一项错了。
 */
export function labelError(status: number, body?: unknown): string {
  const b = (body ?? {}) as { message?: string; errors?: { code?: string; message?: string }[] }
  const msg = b.message ?? ''
  if (status === 422) {
    if (b.errors?.some((e) => e.code === 'already_exists')) return '已有同名标签，换个名字'
    if (/color/i.test(msg) || b.errors?.some((e) => /color/i.test(e.message ?? ''))) {
      return '颜色要 6 位十六进制，例如 d73a4a'
    }
    return msg || 'GitHub 拒绝了这次修改，检查名称与颜色'
  }
  if (status === 403) return '没有推送权限，改标签需要 write 权限'
  if (status === 404) return '标签不存在，可能已被别人删掉'
  return msg || `操作失败（${status}）`
}
