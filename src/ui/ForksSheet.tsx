import { useCallback, useEffect, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { findMyFork, forkHint, sortForks } from '../lib/forks'
import {
  locateForks,
  planForkUpdates,
  runForkUpdates,
  summarizeForkUpdates,
  type ForkSyncState,
  type ForkUpdateResult,
} from '../lib/fork-update'
import type { MultiAccount } from '../lib/multi'
import { collectAllPages } from '../lib/star-sync'
import type { Fork, Repo } from '../lib/types'
import { Icon } from './icons'
import { useKeptScroll, useKeptState } from './useKept'

interface Props {
  repo: Repo
  client: GitHubClient | null
  login: string | null
  onClose: () => void
  onToast: (msg: string) => void
  onAudit: (detail: string) => void
  onOpenRepo: (repo: Repo) => void
  /** 有多个账号时，复刻改成先选账号；只有一个账号时不传 */
  onMultiFork?: () => void
  accountCount?: number
  /** 批量复刻之后重新拉一次列表 */
  forkTick?: number
  /** 无令牌模式：只读列表，不显示复刻按钮 */
  readOnly?: boolean
  /** 可用于批量更新的令牌账号 */
  accounts?: MultiAccount[]
  /** 检查某个账号自己的 fork 与上游差多少，由 App 取该账号的客户端 */
  compareFork?: (accountId: string, fork: Fork, upstream: Repo) => Promise<ForkSyncState>
  /** 用指定账号同步自己的 fork；返回成功文案，失败抛错 */
  updateFork?: (accountId: string, fork: Fork, branch: string) => Promise<string>
  /** 更新成功后的全局刷新通知（App 可借此清理状态） */
  onUpdated?: () => void
  /** 面板内子面板的返回键 */
  registerBack?: (fn: () => boolean) => () => void
}

const STATE_TEXT: Record<ForkSyncState, string> = {
  identical: '与上游一致',
  behind: '落后上游，可以更新',
  ahead: '已包含上游全部提交',
  diverged: '与上游分叉，更新可能产生冲突',
  unknown: '状态未知，执行时重试',
}

function relTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const d = Math.floor((Date.now() - t) / 86400000)
  if (d < 1) return '今天'
  if (d < 30) return `${d} 天前`
  if (d < 365) return `${Math.floor(d / 30)} 个月前`
  return `${Math.floor(d / 365)} 年前`
}

export function ForksSheet(p: Props) {
  /*
   * 列表按仓库留存：从复刻列表点进某个复刻、再退回来，先拿上次的列表顶住，
   * 同时后台重拉一次。否则每次退回都清空重来，页面闪一下 skeleton，
   * 滚到一半的位置也没了。key 带 full_name，换个仓库不会串到上一个的复刻。
   */
  const [forks, setForks] = useKeptState<Fork[]>(`forks:list:${p.repo.full_name}`, [])
  const [loading, setLoading] = useState(forks.length === 0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [truncated, setTruncated] = useState(false)
  const scrollRef = useKeptScroll<HTMLDivElement>(`forks:scroll:${p.repo.full_name}`)

  /** 多账号批量更新子面板 */
  const [batchOpen, setBatchOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [updating, setUpdating] = useState(false)
  const [batchError, setBatchError] = useState<string | null>(null)
  const [stateByAccount, setStateByAccount] = useState<Record<string, ForkSyncState>>({})
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [results, setResults] = useState<ForkUpdateResult[]>([])
  const [summary, setSummary] = useState<string | null>(null)
  const accounts = p.accounts ?? []
  const canBatch =
    !p.readOnly &&
    accounts.length > 1 &&
    !!p.compareFork &&
    !!p.updateFork &&
    !truncated

  const load = useCallback(async (fresh = false) => {
    if (!p.client) return
    setLoading(true)
    setError(null)
    try {
      // 批量更新要按账号定位 fork，只看第一页 30 条会把后面的账号误判成「尚未复刻」
      const collected = await collectAllPages<Fork>(
        async (page) => {
          const { data, link } = await p.client!.listForks(p.repo.owner, p.repo.name, page, 100, fresh)
          return { rows: data, linkNext: Boolean(link?.next) }
        },
        (f) => String(f.id),
        { perPage: 100 },
      )
      setForks(sortForks(collected.items))
      setTruncated(collected.truncated)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [p.client, p.repo.owner, p.repo.name, p.forkTick])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setBatchOpen(false)
    setStateByAccount({})
    setResults([])
    setSummary(null)
    setBatchError(null)
    setTruncated(false)
  }, [p.repo.full_name])

  useEffect(() => {
    if (!batchOpen || !p.registerBack) return
    return p.registerBack(() => {
      if (!updating) setBatchOpen(false)
      return true
    })
  }, [batchOpen, updating, p.registerBack])

  const mine = findMyFork(forks, p.login)

  const forksByAccount = locateForks(forks, accounts)
  const tasks = planForkUpdates(accounts, forksByAccount, stateByAccount, p.repo.default_branch)
  const plannedCount = tasks.filter((t) => !t.skip).length

  async function checkAll() {
    if (!p.compareFork || checking) return
    setChecking(true)
    setBatchError(null)
    setStateByAccount({})
    setResults([])
    setSummary(null)
    const failures: string[] = []
    const map = locateForks(forks, accounts)
    const next: Record<string, ForkSyncState> = {}
    await Promise.all(
      accounts.map(async (a) => {
        const fork = map[a.id]
        if (!fork) {
          next[a.id] = 'unknown'
          return
        }
        try {
          next[a.id] = await p.compareFork!(a.id, fork, p.repo)
        } catch (err) {
          next[a.id] = 'unknown'
          failures.push(`${a.label}：${(err as Error).message}`)
        }
      }),
    )
    setStateByAccount(next)
    if (failures.length) setBatchError(`有 ${failures.length} 个账号未能检查：${failures[0]}`)
    setChecking(false)
  }

  function openBatch() {
    setBatchOpen(true)
    void checkAll()
  }

  async function runBatch() {
    if (!p.updateFork || updating) return
    setUpdating(true)
    setResults([])
    setSummary(null)
    const total = tasks.filter((t) => !t.skip).length
    let done = 0
    setProgress({ done: 0, total })
    const res = await runForkUpdates(
      tasks,
      async (t) => {
        if (!t.fork) throw new Error('尚未复刻上游')
        return p.updateFork!(t.id, t.fork, t.branch)
      },
      {
        gap: 160,
        onDone: (r) => {
          if (r.outcome !== 'skipped') {
            done += 1
            setProgress({ done, total })
          }
          setResults((prev) => [...prev, r])
        },
      },
    )
    setUpdating(false)
    const text = summarizeForkUpdates(res)
    setSummary(text)
    if (res.some((r) => r.outcome === 'updated')) {
      p.onAudit(`批量更新复刻：${text}`)
      if (p.onUpdated) p.onUpdated()
      else void load(true)
    }
  }

  async function fork() {
    if (!p.client || busy) return
    setBusy(true)
    setError(null)
    try {
      const { data } = await p.client.createFork(p.repo.owner, p.repo.name)
      if (data) setForks((prev) => sortForks([data, ...prev.filter((f) => f.full_name !== data.full_name)]))
      p.onAudit(`复刻 ${p.repo.full_name}`)
      p.onToast('已提交复刻，稍后出现在你的仓库里')
      // 复刻是后台队列任务，几秒后再取一次列表
      window.setTimeout(() => void load(true), 3000)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" ref={scrollRef} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3>复刻</h3>
            <div className="sheet-sub">
              {p.repo.full_name} · {forks.length} 份
            </div>
          </div>
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭" style={{ marginTop: -4 }}>
            <Icon name="close" size={16} />
          </button>
        </div>

        {error && (
          <div className="errline" style={{ marginTop: 10 }}>
            {error}
          </div>
        )}

        <div className="forkbox">
          <div style={{ fontSize: 11.5, color: 'var(--text-3)', lineHeight: 1.55 }}>
            {forkHint(forks, p.login)}
          </div>
          {p.readOnly ? (
            <div className="hint" style={{ marginTop: 9 }}>
              无令牌模式只能看复刻列表，复刻需要令牌。
            </div>
          ) : mine ? (
            <>
              <button
                className="btn blue block"
                style={{ marginTop: 9 }}
                onClick={() => p.onOpenRepo(mine)}
              >
                <Icon name="fork" size={14} />
                打开我的复刻
              </button>
              {p.onMultiFork && (
                <button
                  className="btn block ghost"
                  style={{ marginTop: 8 }}
                  onClick={p.onMultiFork}
                >
                  <Icon name="select" size={14} />
                  让其他账号也复刻（{p.accountCount ?? 2} 个账号可选）
                </button>
              )}
            </>
          ) : p.onMultiFork ? (
            <button className="btn blue block" style={{ marginTop: 9 }} onClick={p.onMultiFork}>
              <Icon name="fork" size={14} />
              复刻到多个账号（{p.accountCount ?? 2} 个可选）
            </button>
          ) : (
            <button className="btn blue block" style={{ marginTop: 9 }} disabled={busy} onClick={() => void fork()}>
              <Icon name="fork" size={14} />
              {busy ? '提交中…' : '复刻到我的账号'}
            </button>
          )}
          <div className="hint" style={{ marginTop: 7 }}>
            复刻是 GitHub 的异步任务，返回 202 之后要等几秒才出现在你的仓库列表里。
          </div>
          {!p.readOnly && accounts.length > 1 && truncated && (
            <div className="warnbox" style={{ marginTop: 9 }}>
              <Icon name="warn" size={13} />
              <span>复刻列表没有取全，暂时不能批量更新；刷新后再试。</span>
            </div>
          )}
          {canBatch && (
            <button
              className="btn block ghost"
              style={{ marginTop: 8 }}
              disabled={updating}
              onClick={() => (batchOpen ? setBatchOpen(false) : openBatch())}
            >
              <Icon name="refresh" size={14} />
              {batchOpen ? '收起批量更新' : `批量更新我的复刻（${accounts.length} 个账号）`}
            </button>
          )}
        </div>

        {batchOpen && canBatch && (
          <div className="panel" style={{ marginTop: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <b style={{ fontSize: 13 }}>批量更新各自的复刻</b>
              <span className="spacer" />
              <button
                className="icon-btn"
                aria-label="关闭批量更新"
                disabled={updating}
                onClick={() => setBatchOpen(false)}
              >
                <Icon name="close" size={14} />
              </button>
            </div>
            <div className="hint" style={{ marginTop: 4, lineHeight: 1.6 }}>
              每个账号用各自的令牌检查并同步自己的 fork；已是最新或领先上游的会跳过，分叉的交给 GitHub 判定，失败不影响其它账号。
            </div>
            {batchError && (
              <div className="errline" style={{ marginTop: 8 }}>
                {batchError}
              </div>
            )}
            {checking && <div className="hint" style={{ marginTop: 8 }}>正在检查各账号的复刻状态…</div>}
            <div className="multi-list" style={{ marginTop: 8 }}>
              {tasks.map((t) => {
                const fork = t.fork
                const res = results.find((r) => r.id === t.id)
                const account = accounts.find((a) => a.id === t.id)
                return (
                  <div key={t.id} className="multi-row" style={{ cursor: 'default' }}>
                    <span className="multi-avatar">
                      {account?.avatarUrl ? (
                        <img src={account.avatarUrl} alt="" loading="lazy" />
                      ) : (
                        (t.login ?? t.label).slice(0, 1).toUpperCase()
                      )}
                    </span>
                    <span className="multi-main">
                      <b className="ellipsis">{t.label}</b>
                      <i className="ellipsis">
                        {res
                          ? res.text
                          : checking
                            ? '正在检查…'
                            : fork
                              ? `${t.skip ?? STATE_TEXT[t.state]} · ${fork.full_name}`
                              : `${t.skip ?? '尚未复刻上游'}`}
                      </i>
                    </span>
                    {res ? (
                      <span className={`multi-res${res.ok ? (res.outcome === 'skipped' ? ' skip' : ' ok') : ' bad'}`}>
                        <Icon name={res.ok ? (res.outcome === 'skipped' ? 'minus' : 'check') : 'close'} size={13} />
                      </span>
                    ) : t.skip ? (
                      <span className="multi-tag on">{fork ? (t.state === 'identical' || t.state === 'ahead' ? '最新' : '跳过') : '未复刻'}</span>
                    ) : (
                      <span className="multi-tag">{t.state === 'diverged' ? '分叉' : t.state === 'behind' ? '落后' : '待定'}</span>
                    )}
                  </div>
                )
              })}
            </div>
            {updating && (
              <>
                <div className="multi-bar">
                  <span
                    style={{
                      width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                    }}
                  />
                </div>
                <div className="hint" style={{ marginTop: 4 }}>
                  正在更新 {progress.done}/{progress.total}…
                </div>
              </>
            )}
            {summary && (
              <div className="warnbox" style={{ marginTop: 8 }}>
                <Icon name="check" size={13} />
                <span>{summary}</span>
              </div>
            )}
            <button
              className="btn blue block"
              style={{ marginTop: 10 }}
              disabled={checking || updating || plannedCount === 0}
              onClick={() => void runBatch()}
            >
              {updating
                ? `正在更新 ${progress.done}/${progress.total}…`
                : plannedCount === 0
                  ? '没有需要更新的复刻'
                  : `更新 ${plannedCount} 个复刻`}
            </button>
            <button
              className="btn ghost block"
              style={{ marginTop: 8 }}
              disabled={checking || updating}
              onClick={() => void checkAll()}
            >
              {checking ? '检查中…' : '重新检查状态'}
            </button>
          </div>
        )}

        <div className="list-head" style={{ padding: '16px 0 4px' }}>
          <b>全部复刻</b>
          <button onClick={() => void load(true)}>刷新</button>
        </div>

        {loading && forks.length === 0 && <div className="hint">正在读取…</div>}
        {!loading && forks.length === 0 && !error && (
          <div className="hint" style={{ padding: '8px 0' }}>还没有人复刻这个仓库。</div>
        )}

        <div className="mini-list">
          {forks.map((f) => (
            <button className="fork-row" key={f.id} onClick={() => p.onOpenRepo(f)}>
              <span className="fork-ic">
                <Icon name="fork" size={14} />
              </span>
              <span className="mini-main">
                <span className="mini-title ellipsis">
                  {f.owner}
                  <span style={{ color: 'var(--text-dim)' }}>/{f.name}</span>
                  {p.login && f.owner.toLowerCase() === p.login.toLowerCase() && (
                    <span className="badge" style={{ marginLeft: 6 }}>你</span>
                  )}
                </span>
                <span className="mini-sub">
                  ★ {f.stargazers_count} · 复刻于 {relTime(f.created_at)}
                </span>
              </span>
              <Icon name="chevron" size={12} className="act-arrow" />
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
