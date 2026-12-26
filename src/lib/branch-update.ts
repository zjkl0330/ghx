/**
 * 分支更新（快进）的纯逻辑。
 *
 * 方向必须明确：要更新的是目标（base），来源（head）是新提交所在的一边。
 * 与 GitHub compare 的 `base...head` 一致：ahead_by 是 head 比 base 多的提交数。
 *
 * 只允许安全快进：来源领先且目标没有独有提交（ahead>0, behind=0）才把
 * 目标 ref PATCH 到来源 sha，且永远 force:false。分叉、落后都不动。
 */
import type { CompareResult } from './types'

export type BranchUpdateVerdict = 'identical' | 'fast-forward' | 'ahead' | 'diverged' | 'behind'

export interface BranchUpdatePlan {
  verdict: BranchUpdateVerdict
  /** 允许执行快进更新 */
  canApply: boolean
  /** 给用户看的结论与下一步 */
  text: string
  ahead: number
  behind: number
}

/**
 * 判断「把 target 快进到 source」是否可行。
 * compareRefs(base=target, head=source)：
 * - identical / 双 0：一致
 * - behind 或 ahead=0,behind>0：source 落后 target，不倒退
 * - ahead 且 behind=0：可快进
 * - 其它（diverged）：分叉，需要合并或手动解决
 */
export function planBranchUpdate(cmp: CompareResult, target: string, source: string): BranchUpdatePlan {
  const ahead = cmp.ahead_by || 0
  const behind = cmp.behind_by || 0
  if (cmp.status === 'identical' || (ahead === 0 && behind === 0)) {
    return {
      verdict: 'identical',
      canApply: false,
      text: `${target} 与 ${source} 已完全一致，无需更新`,
      ahead: 0,
      behind: 0,
    }
  }
  if (cmp.status === 'behind' || (ahead === 0 && behind > 0)) {
    return {
      verdict: 'behind',
      canApply: false,
      text: `${source} 落后 ${target} ${behind} 个提交，不会用旧分支覆盖`,
      ahead: 0,
      behind,
    }
  }
  if (behind === 0) {
    return {
      verdict: 'fast-forward',
      canApply: true,
      text: `可将 ${target} 快进到 ${source}（新增 ${ahead} 个提交）`,
      ahead,
      behind: 0,
    }
  }
  return {
    verdict: 'diverged',
    canApply: false,
    text: `${target} 与 ${source} 已分叉（领先 ${ahead} · 落后 ${behind}），需要合并或手动解决`,
    ahead,
    behind,
  }
}

/** 把分支更新的失败翻成用户能照着做的中文；不认识的错误原样返回 */
export function describeBranchUpdateError(message: string | undefined | null): string {
  const m = (message ?? '').trim()
  if (!m) return '更新分支失败，请稍后重试'
  if (/protected branch|branch protection/i.test(m)) {
    return '目标分支受保护，无法快进更新；请先到仓库设置里调整分支保护规则'
  }
  if (/fast.?forward|non-fast-forward/i.test(m)) {
    return '目标分支有新提交，不能快进；请先合并或手动解决后再更新'
  }
  if (/permission|forbidden|403|not accessible|access denied/i.test(m)) {
    return '没有更新该分支的权限：令牌需要 contents:write scope，且对该仓库有推送权限'
  }
  if (/reference does not exist|not found|404|no ref/i.test(m)) {
    return '目标分支或来源分支已不存在，刷新列表后重试'
  }
  if (/422|validation/i.test(m)) {
    return 'GitHub 拒绝了这次更新：分支可能受保护或信息已过期，刷新后重试'
  }
  return m
}
