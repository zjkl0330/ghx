/**
 * 分支对比的纯逻辑：文案、统计、把 compare 的文件结构喂给现有的 diff 视图。
 *
 * 和界面分开写，是因为「领先 / 落后 / 分叉」这三句话很容易写反 ——
 * `ahead_by` 是 head 比 base 多的提交数，`behind_by` 是相反方向。
 * 放在这里可以直接喂假数据跑单测。
 */
import type { PullFile } from './pulls'
import type { CompareFile, CompareResult } from './types'

export interface CompareSide {
  base: string
  head: string
}

/** 交换方向。对比页顶部那个「交换」按钮用它，避免两处各写一遍 */
export function swapCompare(s: CompareSide): CompareSide {
  return { base: s.head, head: s.base }
}

/**
 * 一句话说清两个 ref 的关系。
 *
 * 不写「+12 / −3」，那是文件行数；这里说的是提交数，混在一起最容易误读。
 */
export function compareSummary(r: CompareResult, base: string, head: string): string {
  switch (r.status) {
    case 'identical':
      return `${head} 与 ${base} 内容完全一致`
    case 'ahead':
      return `${head} 比 ${base} 多 ${r.ahead_by} 个提交`
    case 'behind':
      return `${head} 落后 ${base} ${r.behind_by} 个提交`
    default:
      return `${head} 领先 ${r.ahead_by} 个、落后 ${r.behind_by} 个提交（已分叉）`
  }
}

export interface CompareStats {
  ahead: number
  behind: number
  commits: number
  files: number
}

/**
 * GitHub compare 接口的硬上限。超过就悄悄截断，响应里不给「还有多少没返回」——
 * 不提示的话，用户会以为「这个分支只改了 300 个文件」。
 */
export const COMPARE_FILE_CAP = 300
export const COMPARE_COMMIT_CAP = 250

export interface CompareTruncation {
  /** 文件数已经顶到上限：真实数量只会更多，这一页拿不到 */
  files: boolean
  /** total_commits 大于实到的提交数：列表被截断 */
  commits: boolean
}

export function compareTruncation(r: CompareResult): CompareTruncation {
  const got = r.commits?.length ?? 0
  return {
    files: (r.files?.length ?? 0) >= COMPARE_FILE_CAP,
    /*
     * 用 total 与实到数量比，而不是跟 250 比：total 正好 250 时既可能是截断
     * 也可能就是全部，按「没截断」处理 —— 少说一句比说错一句强。
     */
    commits: got > 0 && (r.total_commits ?? 0) > got,
  }
}


export function compareStats(r: CompareResult): CompareStats {
  // total_commits 在 identical 时是 0；commits 数组可能被 GitHub 截断到 250
  return {
    ahead: r.ahead_by || 0,
    behind: r.behind_by || 0,
    commits: r.total_commits || 0,
    files: r.files?.length ?? 0,
  }
}

/**
 * compare 的文件结构与 PR 的 PullFile 一致（status 少一个 unchanged），
 * 直接转过去就能复用 DiffView —— diff 的折叠、截断、二进制提示都不用再写一份。
 */
export function asPullFiles(files: CompareFile[] | undefined): PullFile[] {
  return (files ?? []).map((f) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    changes: f.changes,
    ...(f.patch ? { patch: f.patch } : {}),
    ...(f.previous_filename ? { previous_filename: f.previous_filename } : {}),
  }))
}

/** 提交信息只取首行；主题里的换行会把列表撑成两行 */
export function commitSubject(message: string): string {
  const line = (message ?? '').split('\n')[0].trim()
  return line || '（没有提交信息）'
}
