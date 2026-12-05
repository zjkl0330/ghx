/**
 * 里程碑（Milestone）。
 *
 * REST 端点齐全，成本很低：
 * - `GET    /repos/{o}/{r}/milestones` 列表
 * - `POST   /repos/{o}/{r}/milestones` 新建
 * - `PATCH  /repos/{o}/{r}/milestones/{n}` 改名 / 改描述 / 改截止日期 / 关闭重开
 * - `DELETE /repos/{o}/{r}/milestones/{n}` 删除（issue 上的这个里程碑会被摘掉）
 * - `PATCH  /repos/{o}/{r}/issues/{n}` body `{ milestone: number | null }` 设置到 issue
 *
 * 设置走 Issue 的 PATCH 而不是单独端点 —— GitHub 没有「把 issue 挪到某个 milestone」
 * 的专用接口。传 `null` 是移出里程碑，传数字是设置。
 *
 * 进度口径：`closed_issues / (open_issues + closed_issues)`。
 * PR 也在里面（GitHub 把 PR 当 issue 计数），这一点界面上要说明，
 * 否则「里程碑 5 个 issue 关了 3 个」和列表里看到的 issue 数对不上。
 */

export interface Milestone {
  number: number
  title: string
  state: 'open' | 'closed'
  description: string | null
  open_issues: number
  closed_issues: number
  created_at: string
  updated_at: string
  /** 截止日期；没设就是 null */
  due_on: string | null
  closed_at: string | null
  html_url?: string
}

/** 里程碑的完成进度，0–100 的整数。总数 0 时返回 0 而不是 NaN */
export function milestoneProgress(m: Milestone): number {
  const total = (m.open_issues || 0) + (m.closed_issues || 0)
  if (total <= 0) return 0
  return Math.round(((m.closed_issues || 0) / total) * 100)
}

export type DueTone = 'none' | 'ok' | 'soon' | 'over'

/**
 * 截止日期的相对说法。
 *
 * `soon` 是「7 天内到期」，`over` 是「已经过期但还没关」。
 * 已关闭的里程碑不管到期日 —— 关掉就是收工了，再标红没有意义。
 */
export function dueInfo(
  m: Milestone,
  now = Date.now(),
): { text: string; tone: DueTone } {
  if (!m.due_on) return { text: '', tone: 'none' }
  const t = Date.parse(m.due_on)
  if (Number.isNaN(t)) return { text: '', tone: 'none' }

  const days = Math.ceil((t - now) / 86_400_000)
  if (m.state === 'closed' || days < 0) {
    if (days < 0 && m.state !== 'closed') {
      const over = Math.abs(days)
      return { text: `逾期 ${over} 天`, tone: 'over' }
    }
    return { text: formatDue(m.due_on), tone: 'none' }
  }
  if (days <= 7) return { text: days === 0 ? '今天到期' : `还剩 ${days} 天`, tone: 'soon' }
  return { text: formatDue(m.due_on), tone: 'ok' }
}

/** "2026-12-01T00:00:00Z" → "12-01" */
export function formatDue(due: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(due)
  return m ? `${m[2]}-${m[3]}` : due
}

/** 下拉 / chips 里显示的文字，带上号与进度 */
export function milestoneLabel(m: Milestone): string {
  return m.title
}

/** 选中的里程碑在列表里还在不在 —— 删掉后筛选条会指向一个不存在的号 */
export function milestoneExists(list: Milestone[], number: string): boolean {
  if (!number || number === 'none' || number === '*') return true
  return list.some((m) => String(m.number) === number)
}

const enc = (s: string) => encodeURIComponent(s)

export async function listMilestones(
  client: { request: <T>(path: string, init?: RequestInit, opts?: { fresh?: boolean }) => Promise<{ data: T }> },
  owner: string,
  repo: string,
  fresh = false,
): Promise<Milestone[]> {
  const { data } = await client.request<Milestone[]>(
    `/repos/${enc(owner)}/${enc(repo)}/milestones?state=all&per_page=50&sort=due_on&direction=asc`,
    {},
    { fresh },
  )
  return Array.isArray(data) ? data : []
}

/**
 * 设置或清除某个 Issue 的里程碑。
 *
 * `milestone` 传 null 表示移出。返回 PATCH 后的 Issue（只要 milestone 字段），
 * 调用方用它直接更新界面，不再重拉整条 —— 重拉会连带刷掉未提交的本地状态。
 */
export async function setMilestone(
  client: {
    request: <T>(path: string, init?: RequestInit) => Promise<{ data: T }>
  },
  owner: string,
  repo: string,
  issueNumber: number,
  milestone: number | null,
): Promise<{ number: number | null }> {
  const { data } = await client.request<{ milestone?: { number?: number } | null }>(
    `/repos/${enc(owner)}/${enc(repo)}/issues/${issueNumber}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ milestone }),
    } as RequestInit,
  )
  return { number: data?.milestone?.number ?? null }
}

/**
 * 里程碑的增、改、关、删。
 *
 * 三个要点：
 * 1. `due_on` 只认带时间的 ISO 8601（`2026-12-31T00:00:00Z`）。
 *    `<input type="date">` 给的是 `YYYY-MM-DD`，直接发会 422，必须补时间。
 * 2. 关掉（PATCH state=closed）不等于删除：issue 还挂在上面，只是不再收新活。
 *    删除才会把 issue 上的这个里程碑摘掉。
 * 3. 重名会 422（already_exists），和标签一样要单独提示。
 */
export interface MilestoneInput {
  title: string
  description?: string | null
  /** `YYYY-MM-DD`，空串表示不设截止日期 */
  due?: string | null
  state?: 'open' | 'closed'
}

/** 表单里的日期 → API 要的 ISO。格式不对返回 null，交给界面拦下 */
export function dueToIso(day: string): string | null {
  const s = (day ?? '').trim()
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s)
  if (!m) return null
  const d = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  // Date.parse 会把 02-30 进位成 03-02，必须按年月日回比，否则「不存在的日期」会被悄悄改掉
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() + 1 !== Number(m[2]) || d.getUTCDate() !== Number(m[3])) {
    return null
  }
  return `${s}T00:00:00Z`
}

/** API 的 ISO → `<input type="date">` 的 `YYYY-MM-DD` */
export function isoToDay(iso: string | null | undefined): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso ?? '')
  return m ? m[1] : ''
}

export async function createMilestone(
  client: { request: <T>(path: string, init?: RequestInit) => Promise<{ data: T }> },
  owner: string,
  repo: string,
  input: MilestoneInput,
): Promise<Milestone> {
  const body: Record<string, unknown> = { title: input.title.trim() }
  const desc = input.description?.trim()
  if (desc) body.description = desc
  if (input.due) {
    const iso = dueToIso(input.due)
    if (iso) body.due_on = iso
  }
  const { data } = await client.request<Milestone>(`/repos/${enc(owner)}/${enc(repo)}/milestones`, {
    method: 'POST',
    body: JSON.stringify(body),
  })
  return data
}

/**
 * 改里程碑。`due` 传空串是「清掉截止日期」，传 undefined 是不动。
 * 清空必须发 `due_on: null` —— 发空串 GitHub 会 422。
 */
export async function updateMilestone(
  client: { request: <T>(path: string, init?: RequestInit) => Promise<{ data: T }> },
  owner: string,
  repo: string,
  number: number,
  patch: { title?: string; description?: string | null; due?: string | null; state?: 'open' | 'closed' },
): Promise<Milestone> {
  const body: Record<string, unknown> = {}
  if (patch.title !== undefined && patch.title.trim()) body.title = patch.title.trim()
  if (patch.description !== undefined) body.description = patch.description ?? ''
  if (patch.state !== undefined) body.state = patch.state
  if (patch.due !== undefined) {
    if (!patch.due) body.due_on = null
    else {
      const iso = dueToIso(patch.due)
      if (iso) body.due_on = iso
    }
  }

  const { data } = await client.request<Milestone>(
    `/repos/${enc(owner)}/${enc(repo)}/milestones/${number}`,
    { method: 'PATCH', body: JSON.stringify(body) },
  )
  return data
}

export async function deleteMilestone(
  client: { request: <T>(path: string, init?: RequestInit) => Promise<{ data: T }> },
  owner: string,
  repo: string,
  number: number,
): Promise<void> {
  await client.request<null>(`/repos/${enc(owner)}/${enc(repo)}/milestones/${number}`, {
    method: 'DELETE',
  })
}

/** 与标签同一套口径：403 是权限，422 要分清重名与日期格式 */
export function milestoneError(status: number, body?: unknown): string {
  const b = (body ?? {}) as { message?: string; errors?: { code?: string; message?: string }[] }
  const msg = b.message ?? ''
  if (status === 422) {
    if (b.errors?.some((e) => e.code === 'already_exists')) return '已有同名里程碑，换个名字'
    if (/due/i.test(msg) || b.errors?.some((e) => /due/i.test(e.message ?? ''))) {
      return '截止日期格式不对，用 YYYY-MM-DD'
    }
    return msg || 'GitHub 拒绝了这次修改，检查标题与日期'
  }
  if (status === 403) return '没有推送权限，改里程碑需要 write 权限'
  if (status === 404) return '里程碑不存在，可能已被别人删掉'
  return msg || `操作失败（${status}）`
}
