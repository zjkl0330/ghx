/**
 * 个人 fork 的主分支更新提醒。
 *
 * 只检查自己有推送权限的 fork：用 compare 比较「上游默认分支 → 自己 fork 的默认分支」，
 * 自己的分支落后上游时给出提醒文案和可同步的条目。
 */
import { canSyncFork } from './repo-meta'
import type { CompareResult, Repo } from './types'

/**
 * 是否值得检查这个 fork 的上游状态。
 *
 * 注意不能直接复用 `canSyncFork`：`/user/repos` 列表里的 fork 往往不带
 * `parent`，而 `canSyncFork` 要求 parent 存在，会把所有候选都筛掉。
 * 这里只判断「是自己的 fork、未归档、有推送权限」，parent 由调用方补拉。
 */
function canCheckFork(repo: Repo, login: string | null): boolean {
  if (!repo.fork || repo.archived) return false
  if (repo.permissions) return repo.permissions.push
  return !!login && repo.owner.toLowerCase() === login.toLowerCase()
}

export interface ForkReminderItem {
  repo: Repo
  /** 自己 fork 要同步的分支 */
  branch: string
  upstream: string
  upstreamBranch: string
  behind: number
  ahead: number
  text: string
}

/**
 * 落后上游时的提醒文案；没有落后（一致、领先）返回空串。
 * ahead_by 是 fork 自己多出来的提交，behind_by 才是上游新增、fork 还没拿到的提交。
 */
export function forkBehindText(cmp: CompareResult | null | undefined): string {
  const behind = cmp?.behind_by || 0
  if (!cmp || behind <= 0) return ''
  const ahead = cmp.ahead_by || 0
  if (ahead > 0) {
    return `主分支已分叉：落后上游 ${behind} 个提交，领先 ${ahead} 个`
  }
  return `主分支落后上游 ${behind} 个提交`
}

/**
 * 选出本轮要检查的 fork。
 *
 * 仓库很多时逐个 compare 会吃掉大量配额，所以最多检查最近推送的 limit 个，
 * 并告诉调用方还有多少个没查。
 */
export function pickForkCheckTargets(
  repos: Repo[],
  login: string | null,
  limit = 60,
  ignored?: ReadonlySet<string>,
): { targets: Repo[]; skipped: number } {
  const skip = ignored ? new Set([...ignored].map((s) => s.toLowerCase())) : null
  const ownForks = repos.filter(
    (r) => canCheckFork(r, login) && !(skip && skip.has(r.full_name.toLowerCase())),
  )
  if (ownForks.length <= limit) return { targets: ownForks, skipped: 0 }
  const sorted = [...ownForks].sort((a, b) => {
    const ta = Date.parse(a.pushed_at)
    const tb = Date.parse(b.pushed_at)
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta)
  })
  return { targets: sorted.slice(0, limit), skipped: ownForks.length - limit }
}

/** 把成功拿到的 compare 结果整理成「主分支有更新」的提醒列表 */
export function buildForkReminders(
  repos: Repo[],
  compareByRepo: Record<string, CompareResult | undefined>,
  login: string | null,
  ignored?: ReadonlySet<string>,
): ForkReminderItem[] {
  const skip = ignored ? new Set([...ignored].map((s) => s.toLowerCase())) : null
  const out: ForkReminderItem[] = []
  for (const repo of repos) {
    if (!canSyncFork(repo, login)) continue
    if (skip && skip.has(repo.full_name.toLowerCase())) continue
    const parent = repo.parent
    if (!parent) continue
    const cmp = compareByRepo[repo.full_name]
    const text = forkBehindText(cmp)
    if (!cmp || !text) continue
    out.push({
      repo,
      branch: repo.default_branch,
      upstream: parent.full_name,
      upstreamBranch: parent.default_branch,
      behind: cmp.behind_by || 0,
      ahead: cmp.ahead_by || 0,
      text,
    })
  }
  return out
}
