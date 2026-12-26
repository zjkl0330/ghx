/**
 * 多账号批量更新各自 fork 的纯逻辑。
 *
 * 与「同步当前账号的 fork」不同：这里要逐个账号找到它自己的 fork，
 * 与上游默认分支对比，只对落后或分叉的 fork 做更新。
 * 分页拉全量 /forks 由调用方负责，本模块只做归属定位、判定与回执。
 */
import { findMyFork } from './forks'
import type { MultiAccount } from './multi'
import type { Fork, Repo } from './types'

export type ForkSyncState = 'identical' | 'behind' | 'ahead' | 'diverged' | 'unknown'

/**
 * 把 compare（上游 → 自己的 fork）的结果翻成批量更新的状态。
 *
 * compareUpstream 的语义：behind_by 是 fork 落后上游的提交数，
 * ahead_by 是 fork 领先上游的独有提交数。
 * - 两个都 0：完全一致；
 * - 落后且没有领先：behind（可以尝试更新）；
 * - 领先且没有落后：ahead（已包含上游全部提交，无需更新）；
 * - 既领先也落后：diverged（更新可能产生冲突，交给 GitHub 判定）。
 */
export function forkSyncStateFromCompare(cmp: {
  ahead_by?: number
  behind_by?: number
  status?: string
}): ForkSyncState {
  const ahead = cmp.ahead_by || 0
  const behind = cmp.behind_by || 0
  if (ahead === 0 && behind === 0) return 'identical'
  if (behind > 0 && ahead === 0) return 'behind'
  if (behind === 0 && ahead > 0) return 'ahead'
  return 'diverged'
}

export interface ForkUpdateTask {
  id: string
  label: string
  login: string | null
  fork: Fork | null
  state: ForkSyncState
  /** 跳过原因（已经最新或还没复刻）；为空表示待更新 */
  skip?: string
  /** 待更新时使用的分支：自己的 fork 默认分支优先，其次上游默认分支 */
  branch: string
}

export interface ForkUpdateResult {
  id: string
  label: string
  ok: boolean
  /** updated：执行成功；skipped：不用动；failed：出错 */
  outcome: 'updated' | 'skipped' | 'failed'
  text: string
}

/** 把全量 fork 列表定位到每个账号自己的 fork（owner 忽略大小写） */
export function locateForks(forks: Repo[], accounts: MultiAccount[]): Record<string, Fork | null> {
  const out: Record<string, Fork | null> = {}
  for (const a of accounts) {
    out[a.id] = a.login ? findMyFork(forks as Fork[], a.login) : null
  }
  return out
}

/**
 * 生成批量更新计划。状态未知（compare 失败）不跳过，让执行阶段重试并给出回执。
 */
export function planForkUpdates(
  accounts: MultiAccount[],
  forksByAccount: Record<string, Fork | null>,
  stateByAccount: Record<string, ForkSyncState>,
  upstreamDefaultBranch: string,
): ForkUpdateTask[] {
  return accounts.map((a) => {
    const fork = forksByAccount[a.id] ?? null
    const state = stateByAccount[a.id] ?? 'unknown'
    let skip: string | undefined
    if (!fork) skip = a.login ? '尚未复刻上游' : '账号未校验'
    else if (state === 'identical') skip = '与上游一致，已是最新'
    else if (state === 'ahead') skip = '已包含上游全部提交，无需更新'
    return {
      id: a.id,
      label: a.label,
      login: a.login,
      fork,
      state,
      skip,
      branch: fork?.default_branch || upstreamDefaultBranch,
    }
  })
}

/** 只对需要更新的任务串行执行；单条失败不打断后面的账号 */
export async function runForkUpdates(
  tasks: ForkUpdateTask[],
  update: (task: ForkUpdateTask) => Promise<string | void>,
  opts: { gap?: number; onDone?: (r: ForkUpdateResult) => void } = {},
): Promise<ForkUpdateResult[]> {
  const gap = opts.gap ?? 140
  const results: ForkUpdateResult[] = []
  for (let i = 0; i < tasks.length; i += 1) {
    const t = tasks[i]
    let r: ForkUpdateResult
    if (t.skip) {
      r = { id: t.id, label: t.label, ok: true, outcome: 'skipped', text: t.skip }
    } else {
      try {
        const text = await update(t)
        r = { id: t.id, label: t.label, ok: true, outcome: 'updated', text: text || '已同步上游' }
      } catch (err) {
        r = { id: t.id, label: t.label, ok: false, outcome: 'failed', text: (err as Error).message }
      }
    }
    results.push(r)
    opts.onDone?.(r)
    if (gap > 0 && i < tasks.length - 1) await new Promise((res) => setTimeout(res, gap))
  }
  return results
}

/** 面板与 toast 用的一行汇总 */
export function summarizeForkUpdates(results: ForkUpdateResult[]): string {
  const updated = results.filter((r) => r.outcome === 'updated').length
  const skipped = results.filter((r) => r.outcome === 'skipped').length
  const failed = results.filter((r) => r.outcome === 'failed').length
  const parts: string[] = []
  if (updated > 0) parts.push(`更新 ${updated} 个`)
  if (skipped > 0) parts.push(`跳过 ${skipped} 个`)
  if (failed > 0) parts.push(`失败 ${failed} 个`)
  return parts.join('，') || '没有可更新的账号'
}
