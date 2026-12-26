/**
 * 跨账号 Star 同步与本地收藏同步的纯逻辑。
 *
 * 这里不碰网络：本模块只回答「两份集合差在哪、哪些要做、最后怎么说」。
 *
 * 默认策略：目标账号原有、源账号没有的 star 默认保留 ——
 * 两个账号的收藏本来就可能不同，差量同步只补源有目标没有的，不替用户做减法。
 * 只有调用方显式开启 removeExtra 才把「目标有、源没有」列为移除项。
 */
import type { Repo } from './types'

export interface StarSyncPlan {
  /** 源有、目标没有：要补 star 的仓库（用源账号快照） */
  add: Repo[]
  /** 目标有、源没有：默认保留；只有 removeExtra 时才进入 remove */
  keep: Repo[]
  /** 目标有、源没有且 removeExtra=true：要取消 star 的仓库 */
  remove: Repo[]
  /** 两边都有，不需要动 */
  same: Repo[]
}

/** 按 full_name 去重（忽略大小写），保留首次出现的顺序与快照 */
export function dedupeRepos(list: Repo[]): Repo[] {
  const seen = new Set<string>()
  const out: Repo[] = []
  for (const r of list) {
    const key = (r.full_name ?? '').toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(r)
  }
  return out
}

/** 对比源账号与目标账号的 star 集合，生成差量计划（忽略大小写） */
export function planStarSync(source: Repo[], target: Repo[], removeExtra = false): StarSyncPlan {
  const src = dedupeRepos(source)
  const dst = dedupeRepos(target)
  const dstNames = new Set(dst.map((r) => r.full_name.toLowerCase()))
  const srcNames = new Set(src.map((r) => r.full_name.toLowerCase()))
  const add = src.filter((r) => !dstNames.has(r.full_name.toLowerCase()))
  const extra = dst.filter((r) => !srcNames.has(r.full_name.toLowerCase()))
  const same = src.filter((r) => dstNames.has(r.full_name.toLowerCase()))
  return {
    add,
    keep: removeExtra ? [] : extra,
    remove: removeExtra ? extra : [],
    same,
  }
}

/** 是否还有实际要发的写请求 */
export function starSyncPending(plan: StarSyncPlan): boolean {
  return plan.add.length > 0 || plan.remove.length > 0
}

/**
 * 全量分页收集时必须继续翻下一页吗？
 * Link 有 next 就继续；没有 Link 时只有满页才可能还有；永远不超过 maxPages。
 */
export function shouldFetchNext(
  hasLinkNext: boolean,
  count: number,
  perPage: number,
  page: number,
  maxPages: number,
): boolean {
  if (page >= maxPages) return false
  if (hasLinkNext) return true
  return count >= perPage
}

export interface CollectedAll<T> {
  items: T[]
  pages: number
  /** 达到 maxPages 但仍满足继续条件：列表可能不完整 */
  truncated: boolean
}

/**
 * 全量拉取分页数据并按 key 去重。
 *
 * - 任一页失败直接抛出：不把半截数据当成「全量」。
 * - 空页立即结束（即使 Link 声称有 next）。
 * - 不足 perPage 且 Link 没有 next 时结束。
 * - 跨页重复按 key 去重，保留首次出现的顺序。
 * - 超过 maxPages 截断并标记 truncated。
 */
export async function collectAllPages<T>(
  fetchPage: (page: number) => Promise<{ rows: T[]; linkNext?: boolean }>,
  keyOf: (item: T) => string,
  opts: { perPage: number; maxPages?: number },
): Promise<CollectedAll<T>> {
  const maxPages = opts.maxPages ?? 20
  const seen = new Set<string>()
  const items: T[] = []
  let pages = 0
  for (let page = 1; page <= maxPages; page += 1) {
    const { rows, linkNext = false } = await fetchPage(page)
    pages = page
    for (const row of rows) {
      const key = keyOf(row)
      if (seen.has(key)) continue
      seen.add(key)
      items.push(row)
    }
    if (rows.length === 0) return { items, pages, truncated: false }
    const moreSignal = linkNext || rows.length >= opts.perPage
    if (!moreSignal) return { items, pages, truncated: false }
    if (page === maxPages) return { items, pages, truncated: true }
  }
  return { items, pages, truncated: false }
}

/** 同步回执：面板与审计共用的人话总结 */
export function starSyncSummary(plan: StarSyncPlan, failedAdd = 0, failedRemove = 0): string {
  const parts: string[] = []
  const added = plan.add.length - failedAdd
  const removed = plan.remove.length - failedRemove
  if (added > 0) parts.push(`新增 ${added} 个 Star`)
  if (removed > 0) parts.push(`移除 ${removed} 个 Star`)
  if (plan.add.length === 0 && plan.remove.length === 0) {
    if (plan.keep.length > 0) return `目标已包含全部源仓库，保留 ${plan.keep.length} 个额外 Star`
    return plan.same.length > 0 ? '两边 Star 已经一致，无需同步' : '两个账号都没有 Star，无需同步'
  }
  if (failedAdd > 0) parts.push(`${failedAdd} 个新增失败`)
  if (failedRemove > 0) parts.push(`${failedRemove} 个移除失败`)
  if (plan.keep.length > 0) parts.push(`保留 ${plan.keep.length} 个目标额外 Star`)
  return parts.join('，')
}
