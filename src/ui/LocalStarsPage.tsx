import { useRef, useState } from 'react'
import type { LocalStar } from '../lib/local-stars'
import type { MultiAccount } from '../lib/multi'
import type { Repo } from '../lib/types'
import { Icon } from './icons'

/**
 * 无令牌模式的「星标」页。
 *
 * GitHub 匿名接口不能 star，所以这里列的是本机收藏；条目只是仓库快照，
 * 点进去仍然走公开仓库页。取消收藏只改本地，不会碰 GitHub。
 *
 * 本机收藏可以通过任意一个已导入的令牌账号同步到 GitHub：
 * 同步只做「补 Star」（PUT 幂等），完成后本地收藏保持不变。
 */
export function LocalStarsPage(p: {
  items: LocalStar[]
  onOpenRepo: (r: Repo) => void
  onUnstar: (r: Repo) => void
  /** 可用令牌账号；没有令牌时为空数组 */
  accounts?: MultiAccount[]
  /** 用指定账号写一条 Star，由 App 层统一取客户端与令牌 */
  writeStarred?: (accountId: string, repo: Repo, starred: boolean) => Promise<void>
  /** 一轮同步结束：App 负责审计与目标账号快照失效 */
  onSyncFinished?: (accountId: string, summary: string, succeeded: string[]) => void | Promise<void>
  onToast?: (msg: string) => void
}) {
  const accounts = p.accounts ?? []
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState('')
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0, current: '' })
  const [results, setResults] = useState<{ name: string; ok: boolean; text: string }[]>([])
  const [summary, setSummary] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 页面卸载或换账号后不再往旧界面写结果 */
  const seq = useRef(0)

  function openSync() {
    setTarget((cur) =>
      cur && accounts.some((a) => a.id === cur) ? cur : (accounts[0]?.id ?? ''),
    )
    setResults([])
    setSummary(null)
    setError(null)
    setOpen(true)
  }

  async function runSync() {
    if (!p.writeStarred || running) return
    if (!target) {
      setError('还没有可用的 GitHub 账号，先到账号页导入令牌。')
      return
    }
    if (p.items.length === 0) return
    const account = accounts.find((a) => a.id === target)
    const who = account?.login ? `@${account.login}` : (account?.label ?? '目标账号')
    const mine = seq.current + 1
    seq.current = mine
    setRunning(true)
    setError(null)
    setSummary(null)
    setResults([])
    const repos = p.items.map((x) => x.repo)
    setProgress({ done: 0, total: repos.length, current: '' })
    const doneRows: { name: string; ok: boolean; text: string }[] = []
    const succeeded: string[] = []
    let failed = 0
    for (let i = 0; i < repos.length; i += 1) {
      if (seq.current !== mine) {
        setRunning(false)
        return
      }
      const repo = repos[i]
      setProgress({ done: i, total: repos.length, current: repo.full_name })
      try {
        await p.writeStarred(target, repo, true)
        doneRows.push({ name: repo.full_name, ok: true, text: '已 Star' })
        succeeded.push(repo.full_name)
      } catch (err) {
        failed += 1
        doneRows.push({ name: repo.full_name, ok: false, text: (err as Error).message })
      }
      if (seq.current !== mine) {
        setRunning(false)
        return
      }
      setResults([...doneRows])
      setProgress({ done: i + 1, total: repos.length, current: '' })
      // 逐条之间留个小间隔：几十上百个 PUT 连着发容易撞二级限流
      if (i < repos.length - 1) await new Promise((r) => setTimeout(r, 120))
    }
    if (seq.current !== mine) return
    const ok = repos.length - failed
    const text =
      failed > 0
        ? `已同步 ${ok} 个到 ${who}，失败 ${failed} 个`
        : `全部 ${ok} 个本地收藏已同步到 ${who}`
    setSummary(text)
    setRunning(false)
    await p.onSyncFinished?.(target, text, succeeded)
    p.onToast?.(text)
  }

  return (
    <div className="page" style={{ marginTop: 0 }}>
      <div className="topbar">
        <b style={{ fontSize: 15 }}>本地收藏</b>
        <span className="who-meta">{p.items.length} 个 · 只存本机</span>
      </div>

      <div className="chips" style={{ paddingTop: 6 }}>
        <button
          className="chip"
          onClick={() => (open ? setOpen(false) : openSync())}
          disabled={running}
          aria-label="同步本地收藏到 GitHub 账号"
        >
          <Icon name="upload" size={12} />
          同步到 GitHub 账号
        </button>
      </div>

      {open && (
        <div className="panel" style={{ margin: '8px 16px 12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <b style={{ fontSize: 13 }}>同步本地收藏到 GitHub</b>
            <span className="spacer" />
            <button
              className="icon-btn"
              aria-label="关闭同步面板"
              disabled={running}
              onClick={() => setOpen(false)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
          {accounts.length === 0 ? (
            <div className="hint" style={{ marginTop: 6, lineHeight: 1.6 }}>
              还没有可用的 GitHub 账号。先导入并校验令牌，再回来这里把本地收藏 Star 到指定账号。
            </div>
          ) : (
            <>
              <div className="hint" style={{ marginTop: 4, lineHeight: 1.6 }}>
                会逐个 Star 到选定账号；本地收藏不会删除，已有的 Star 也不会被取消。
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label>同步到账号</label>
                <select
                  className="input"
                  value={target}
                  disabled={running}
                  onChange={(e) => setTarget(e.target.value)}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.label}
                      {a.login ? ` (@${a.login})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              {error && (
                <div className="errline" style={{ marginTop: 8 }}>
                  {error}
                </div>
              )}
              {running && (
                <>
                  <div className="multi-bar">
                    <span
                      style={{
                        width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="hint" style={{ marginTop: 4 }}>
                    正在同步 {progress.done}/{progress.total}
                    {progress.current ? ` · ${progress.current}` : ''}
                  </div>
                </>
              )}
              {results.length > 0 && (
                <div
                  className="multi-list"
                  style={{ marginTop: 8, maxHeight: 150, overflowY: 'auto' }}
                  aria-live="polite"
                >
                  {results.map((r) => (
                    <div
                      key={r.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 10px',
                        borderBottom: '1px solid var(--line)',
                        fontSize: 11.5,
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          flex: 'none',
                          color: r.ok ? 'var(--green)' : 'var(--red)',
                        }}
                      >
                        <Icon name={r.ok ? 'check' : 'close'} size={12} />
                      </span>
                      <span className="mono ellipsis" style={{ flex: 1, minWidth: 0 }}>
                        {r.name}
                      </span>
                      <span className="ellipsis" style={{ flex: 'none', maxWidth: '45%', color: 'var(--text-dim)' }}>
                        {r.text}
                      </span>
                    </div>
                  ))}
                </div>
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
                disabled={running || p.items.length === 0 || !target || !p.writeStarred}
                onClick={() => void runSync()}
              >
                {running
                  ? `正在同步 ${progress.done}/${progress.total}…`
                  : `同步 ${p.items.length} 个本地收藏`}
              </button>
            </>
          )}
        </div>
      )}

      <div style={{ paddingTop: 0 }}>
        {p.items.length === 0 ? (
          <div className="empty">
            <b>还没有本地收藏</b>
            在仓库列表或热门里点星标，就会出现在这里；不会同步到 GitHub。
          </div>
        ) : (
          <div className="rows">
            {p.items.map(({ repo: r }) => (
              <button key={r.full_name} className="row" onClick={() => p.onOpenRepo(r)}>
                <span className="row-ic">
                  <Icon name="repo" size={15} />
                </span>
                <span className="row-main">
                  <span className="row-l1">
                    <span className="row-name">{r.name}</span>
                    <span className="badge">本地</span>
                  </span>
                  {r.description && (
                    <span className="row-desc">
                      <span className="desc-text">{r.description}</span>
                    </span>
                  )}
                  <span className="row-meta">
                    {r.language && <span>{r.language}</span>}
                    <span
                      className="row-star on"
                      role="button"
                      tabIndex={-1}
                      aria-label="取消本地收藏"
                      title="取消本地收藏"
                      onClick={(e) => {
                        e.stopPropagation()
                        p.onUnstar(r)
                      }}
                    >
                      <Icon name="star" size={13} />
                    </span>
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
