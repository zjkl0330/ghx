/**
 * 数据看板的冷启动快照。
 *
 * 看板一次要打 3–7 个请求（`/user`、最多 3 页仓库、最多 3 页事件），
 * 每次冷启动都从头来一遍就是好几秒空屏。这里把上一次的结果精简后落盘，
 * 下次进来先画出来，网络结果回来再替换。
 *
 * 为什么要精简：`/user/repos` 与 events 的原始对象里带着 license、parent、
 * source、commits 正文这些看板完全用不到的字段，300 + 300 条直接序列化
 * 能有 1–2 MB，写一次 Preferences 就是一次长 IO。只留画图与统计真正读的
 * 字段，体积能压到一百多 KB。
 */

import type { GhEvent } from './stats'
import type { KV } from './storage'
import type { Repo } from './types'

/** 看板数据一天看几次，三天前的统计留着只会误导 */
export const DASH_SNAPSHOT_MAX_AGE = 3 * 24 * 60 * 60_000

/** 单份快照的硬上限。超过就不存 —— 宁可下次多等一会儿，也不要把设备存储写爆 */
export const DASH_SNAPSHOT_MAX_BYTES = 600_000

export interface DashSnapshotData {
  user: unknown
  repos: Repo[]
  events: GhEvent[]
  reposTruncated: boolean
  eventsTruncated: boolean
}

/** 保留看板真正会读的仓库字段，其余（license / parent / source / owner 详情）丢掉 */
export function slimRepos(repos: Repo[]): Repo[] {
  return repos.map((r) => ({
    id: r.id,
    name: r.name,
    full_name: r.full_name,
    owner: r.owner,
    private: r.private,
    visibility: r.visibility,
    archived: r.archived,
    disabled: r.disabled,
    description: r.description ?? null,
    language: r.language ?? null,
    stargazers_count: r.stargazers_count ?? 0,
    forks_count: r.forks_count ?? 0,
    fork: r.fork,
    pushed_at: r.pushed_at,
    updated_at: r.updated_at,
    created_at: r.created_at,
    topics: r.topics,
    default_branch: r.default_branch,
  }))
}

/**
 * 事件只留分类与计数要用的字段。
 *
 * `commits` 数组只用来取长度。超过 20 条就整段丢掉，把原始长度写进 `size` ——
 * commitsOf 的优先级是 distinct_size → commits 长度 → size，只截断不丢弃的话
 * 长度会从 35 变成 20，统计跟着少算。丢掉之后由 size 兜住，数字不漂。
 */
export function slimEvents(events: GhEvent[]): GhEvent[] {
  return events.map((e) => {
    const commits = Array.isArray(e.payload?.commits) ? e.payload!.commits! : null
    const len = commits?.length ?? 0
    return {
      id: e.id,
      type: e.type ?? null,
      created_at: e.created_at ?? null,
      repo: e.repo?.name ? { name: e.repo.name } : null,
      payload: e.payload
        ? {
            size: e.payload.size ?? (len > 20 ? len : null),
            distinct_size: e.payload.distinct_size ?? null,
            commits: commits && len <= 20 ? new Array(len).fill(null) : null,
            action: e.payload.action ?? null,
          }
        : null,
    }
  })
}

export function slimDashData(data: DashSnapshotData): DashSnapshotData {
  return {
    user: data.user,
    repos: slimRepos(data.repos),
    events: slimEvents(data.events),
    reposTruncated: data.reposTruncated,
    eventsTruncated: data.eventsTruncated,
  }
}

function key(tokenId: string): string {
  return `ghx.dash.${tokenId}`
}

export interface DashSnapshot {
  at: number
  data: DashSnapshotData
}

/**
 * 模块级缓存。Preferences 是异步的，页面挂载后等它回来再 setState，
 * 中间会先渲染一次「正在加载」。App 解锁时预热到这里，页面就能同步取。
 */
const memory = new Map<string, DashSnapshot>()

function usable(entry: DashSnapshot, now: number): boolean {
  const age = now - entry.at
  return age >= 0 && age <= DASH_SNAPSHOT_MAX_AGE
}

export function peekDashSnapshot(tokenId: string | null | undefined): DashSnapshot | null {
  if (!tokenId) return null
  return memory.get(tokenId) ?? null
}

/** 从设备存储读进内存。坏数据 / 过期都安静跳过 */
export async function primeDashSnapshot(
  kv: KV | null | undefined,
  tokenId: string | null | undefined,
  now: number = Date.now(),
): Promise<DashSnapshot | null> {
  if (!kv || !tokenId) return null
  const hit = memory.get(tokenId)
  if (hit && usable(hit, now)) return hit
  const got = await readDashSnapshot(kv, tokenId, now)
  if (!got) return null
  memory.set(tokenId, got)
  return got
}

export async function saveDashSnapshot(
  kv: KV | null | undefined,
  tokenId: string | null | undefined,
  data: DashSnapshotData,
  now: number = Date.now(),
): Promise<boolean> {
  if (!tokenId || data.repos.length === 0) return false
  const slim = slimDashData(data)
  let payload: string
  try {
    payload = JSON.stringify({ at: now, tokenId, data: slim })
  } catch {
    return false
  }
  // 超上限连内存都不放：这份数据连渲染都嫌大，留着只会占着内存
  if (payload.length > DASH_SNAPSHOT_MAX_BYTES) return false
  memory.set(tokenId, { at: now, data: slim })
  if (!kv) return false
  try {
    await kv.set(key(tokenId), payload)
    return true
  } catch {
    return false
  }
}

async function readDashSnapshot(
  kv: KV,
  tokenId: string,
  now: number,
): Promise<DashSnapshot | null> {
  try {
    const raw = await kv.get(key(tokenId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as { at: number; tokenId: string; data: DashSnapshotData }
    if (!parsed || typeof parsed.at !== 'number' || parsed.tokenId !== tokenId) return null
    if (!parsed.data || !Array.isArray(parsed.data.repos) || !Array.isArray(parsed.data.events)) {
      return null
    }
    // 时间回拨与过期都当没有
    const age = now - parsed.at
    if (age < 0 || age > DASH_SNAPSHOT_MAX_AGE) return null
    return { data: parsed.data, at: parsed.at }
  } catch {
    return null
  }
}

export async function loadDashSnapshot(
  kv: KV | null | undefined,
  tokenId: string | null | undefined,
  now: number = Date.now(),
): Promise<DashSnapshot | null> {
  if (!tokenId) return null
  const hit = memory.get(tokenId)
  if (hit && usable(hit, now)) return hit
  if (!kv) return null
  return primeDashSnapshot(kv, tokenId, now)
}

/** 锁定 / 切号时把内存那份一起丢掉，别让统计留在 JS 堆里 */
export function forgetDashSnapshot(tokenId: string | null | undefined): void {
  if (tokenId) memory.delete(tokenId)
}

/** 删账号时连设备存储一起清掉 */
export async function clearDashSnapshot(
  kv: KV | null | undefined,
  tokenId: string | null | undefined,
): Promise<void> {
  if (!tokenId) return
  memory.delete(tokenId)
  if (!kv) return
  try {
    await kv.remove(key(tokenId))
  } catch {
    /* 清不掉不影响使用 */
  }
}
