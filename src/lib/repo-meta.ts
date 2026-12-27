import type { CompareResult, Repo } from './types'

/**
 * 仓库详情里那些「GitHub 网页上有、我们原来没显示」的元信息，
 * 全部收敛成纯函数，好单测、也好换文案。
 */

/**
 * fork 相对上游的状态文案。
 *
 * 用户的原话是「fork 仓库的更新最新版不会展示」——本质是不知道该不该同步上游。
 * 所以文案要回答的是「要不要动手」，不是「数字是多少」：
 * 落后就直说落后多少，领先就说是自己多出来的，两边都有就说分叉了。
 */
export function forkStatusText(c: CompareResult | null): string {
  if (!c) return '无法与上游比较'
  const { status, ahead_by, behind_by } = c
  if (status === 'identical') return '与上游一致'
  if (status === 'behind') return `落后上游 ${behind_by} 个提交`
  if (status === 'ahead') return `领先上游 ${ahead_by} 个提交`
  return `已分叉：落后 ${behind_by} · 领先 ${ahead_by}`
}

/** 落后时要不要在界面上「提醒」——只有真的落后才提，领先和一致都不用 */
export function forkNeedsSync(c: CompareResult | null): boolean {
  return !!c && (c.status === 'behind' || (c.status === 'diverged' && c.behind_by > 0))
}

/**
 * 许可证标签。
 *
 * GitHub 对「没选许可证」的仓库也返回一个对象，spdx_id 是 NOASSERTION ——
 * 那不是许可证，显示成「NOASSERTION」只会让人困惑，这里直接当没有。
 */
export function licenseLabel(l: Repo['license']): string | null {
  if (!l) return null
  const id = (l.spdx_id ?? '').trim()
  if (!id || id === 'NOASSERTION') return null
  return id
}

/** 只取日期部分：ISO 时间在详情里展示到分钟没有意义，仓库不会一小时改一次 */
export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : ''
}

/** 「Fork 自 xxx」里要显示的全名；二次 fork 时 source 才是最初那个仓库 */
export function forkOrigin(repo: Repo): { fullName: string; isDirect: boolean } | null {
  if (!repo.fork && !repo.parent && !repo.source) return null
  if (repo.parent?.full_name) return { fullName: repo.parent.full_name, isDirect: true }
  if (repo.source?.full_name) return { fullName: repo.source.full_name, isDirect: false }
  return null
}

/**
 * 这个 fork 现在能不能直接点「更新到上游最新」。
 *
 * 必须是有上游的 fork、未归档，并且对仓库有写权限（merge-upstream 需要写权限）。
 * permissions 只有在 /user/repos 里才稳定存在，缺失时退回「owner 是不是自己」。
 */
export function canSyncFork(repo: Repo, login: string | null): boolean {
  if (!repo.fork || !repo.parent || repo.archived) return false
  if (repo.permissions) return repo.permissions.push
  return !!login && repo.owner.toLowerCase() === login.toLowerCase()
}

/**
 * 上游对比显示「已经没有落后提交」时，同步是空操作：
 * identical 不用动，ahead 说明上游没有新提交可拉。
 */
export function forkUpToDate(c: CompareResult | null): boolean {
  return !!c && c.behind_by === 0
}

/** merge-upstream 返回的 merge_type 翻成一句完成提示 */
export function mergeUpstreamToast(mergeType: string | undefined): string {
  if (mergeType === 'fast-forward') return '已快进同步上游'
  if (mergeType === 'merge') return '已合并上游'
  return '已同步上游'
}
