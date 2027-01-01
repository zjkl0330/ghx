/**
 * 关注仓库的发版提醒（Tentako 的 "notifications about new releases of all your stars"）。
 *
 * 纯逻辑：只回答「这批仓库里哪些有未曾提醒过的新版本」。
 * 指纹按 `owner/repo@tag` 存本机，故同一版本不会反复弹；
 * 用户首次启用时把所有当前版本记为「已看过」，不从历史开始刷屏。
 */
export interface RepoReleaseSnapshot {
  repo: string
  tag: string | null
  publishedAt?: string | null
}

export type SeenReleases = Record<string, string>

export function releaseKey(repo: string, tag: string): string {
  return `${repo.toLowerCase()}@${tag}`
}

/** 首次启用：把当前全部版本作为基线，不产生提醒 */
export function baselineReleases(list: RepoReleaseSnapshot[]): SeenReleases {
  const out: SeenReleases = {}
  for (const r of list) {
    if (r.tag) out[r.repo.toLowerCase()] = r.tag
  }
  return out
}

/** 找出新增版本；返回新提醒与更新后的指纹表 */
export function diffReleases(
  list: RepoReleaseSnapshot[],
  seen: SeenReleases,
): { fresh: RepoReleaseSnapshot[]; next: SeenReleases } {
  const fresh: RepoReleaseSnapshot[] = []
  const next: SeenReleases = { ...seen }
  for (const r of list) {
    if (!r.tag) continue
    const key = r.repo.toLowerCase()
    if (seen[key] === undefined) {
      // 未记录过的仓库按首次见处理，不刷屏
      next[key] = r.tag
      continue
    }
    if (seen[key] !== r.tag) {
      fresh.push(r)
      next[key] = r.tag
    }
  }
  return { fresh, next }
}
