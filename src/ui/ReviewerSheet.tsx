import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import type { IssueUser } from '../lib/issues'
import { listCollaborators } from '../lib/repo-admin'
import type { PullReview } from '../lib/pulls'
import {
  getRequestedReviewers,
  removeRequestedReviewers,
  requestReviewers,
  reviewedBy,
  reviewerCandidates,
  reviewerFailure,
  type ReviewerSet,
} from '../lib/reviewers'
import { Icon } from './icons'
import { isCommitEnter } from '../lib/ime'

const STATE_TEXT: Record<string, string> = {
  APPROVED: '已批准',
  CHANGES_REQUESTED: '要求修改',
  COMMENTED: '已评论',
  DISMISSED: '已忽略',
  PENDING: '待提交',
}

/**
 * 审核人管理。
 *
 * 三件事在界面上必须说清楚：
 * 1. 只能请协作者 —— 不是协作者会 422，与其让用户试错，不如在候选里就只列协作者，
 *    并保留手输（协作者列表需要读权限，拿不到时仍然能请人）。
 * 2. 「重新请求」就是再请一次，会再发一条通知；它不是「催一下」这种本地动作。
 * 3. 撤销只把人从待审列表里拿掉，不会撤销他已经投的票。
 */
export function ReviewerSheet(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  number: number
  /** PR 作者，不能请来审自己的 PR */
  author?: string | null
  me?: string | null
  /** PR 页已经拉到的 reviews，用来列「已审核」并提供重新请求 */
  reviews: PullReview[]
  onClose: () => void
  onToast: (s: string) => void
  onChanged?: (set: ReviewerSet) => void
}) {
  const [set, setSet] = useState<ReviewerSet | null>(null)
  const [collaborators, setCollaborators] = useState<IssueUser[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    if (!p.client) return
    setError(null)
    try {
      setSet(await getRequestedReviewers(p.client, p.owner, p.repo, p.number, true))
    } catch (err) {
      const e = err as { status?: number; body?: unknown; message?: string }
      setError(e.status ? reviewerFailure(e.status, e.body) : (e.message ?? '读取失败'))
    }
    // 协作者列表需要读权限，拿不到不算错误：手输仍然可用
    try {
      setCollaborators(await listCollaborators(p.client, p.owner, p.repo))
    } catch {
      setCollaborators([])
    }
  }, [p.client, p.owner, p.repo, p.number])

  useEffect(() => {
    void load()
  }, [load])

  const done = useMemo(() => reviewedBy(p.reviews), [p.reviews])
  const candidates = useMemo(
    () =>
      reviewerCandidates(collaborators ?? [], {
        author: p.author,
        me: p.me,
        requested: set?.users,
      }),
    [collaborators, p.author, p.me, set?.users],
  )
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return candidates
    return candidates.filter((u) => u.login.toLowerCase().includes(q))
  }, [candidates, query])

  function fail(err: unknown) {
    const e = err as { status?: number; body?: unknown; message?: string }
    p.onToast(e.status ? reviewerFailure(e.status, e.body) : (e.message ?? '操作失败'))
  }

  async function add(login: string) {
    if (!p.client || busy) return
    const name = login.trim().replace(/^@/, '')
    if (!name) return
    if (!/^[A-Za-z0-9-]+$/.test(name)) {
      p.onToast('GitHub 用户名只能包含字母、数字和连字符')
      return
    }
    setBusy(true)
    try {
      const next = await requestReviewers(p.client, p.owner, p.repo, p.number, { users: [name] })
      // POST 返回的是「新增后」的列表；本地合并一次，避免把已有的团队冲掉
      setSet((cur) => ({ users: next.users, teams: cur?.teams ?? next.teams }))
      p.onToast(`已请求 @${name} 审核`)
      setQuery('')
      p.onChanged?.({ users: next.users, teams: set?.teams ?? [] })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function drop(login: string) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await removeRequestedReviewers(p.client, p.owner, p.repo, p.number, { users: [login] })
      setSet((cur) => (cur ? { ...cur, users: cur.users.filter((u) => u.login !== login) } : cur))
      p.onToast(`已撤销对 @${login} 的请求`)
      p.onChanged?.({
        users: (set?.users ?? []).filter((u) => u.login !== login),
        teams: set?.teams ?? [],
      })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  async function dropTeam(slug: string) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await removeRequestedReviewers(p.client, p.owner, p.repo, p.number, { teams: [slug] })
      setSet((cur) => (cur ? { ...cur, teams: cur.teams.filter((t) => t.slug !== slug) } : cur))
      p.onToast(`已撤销对团队 @${slug} 的请求`)
      p.onChanged?.({
        users: set?.users ?? [],
        teams: (set?.teams ?? []).filter((t) => t.slug !== slug),
      })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  /** 重新请求：与首次请求是同一个端点，差别只在文案与用户预期 */
  async function reask(login: string) {
    if (!p.client || busy) return
    setBusy(true)
    try {
      await requestReviewers(p.client, p.owner, p.repo, p.number, { users: [login] })
      p.onToast(`已重新请求 @${login} 审核`)
      await load()
      p.onChanged?.({
        users: [{ login }, ...(set?.users ?? []).filter((u) => u.login !== login)],
        teams: set?.teams ?? [],
      })
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
          <h3>审核人</h3>
          <div className="spacer" />
          <button className="icon-btn" onClick={p.onClose} aria-label="关闭">
            <Icon name="close" size={16} />
          </button>
        </div>

        {error && <div className="warnbox slim">{error}</div>}

        <div className="section-title" style={{ padding: '2px 0 6px' }}>
          等待审核
        </div>
        {set === null && !error && <div className="muted">正在读取…</div>}
        {set && set.users.length === 0 && set.teams.length === 0 && (
          <div className="muted" style={{ paddingBottom: 6 }}>
            还没有指定审核人
          </div>
        )}
        {set && (set.users.length > 0 || set.teams.length > 0) && (
          <div className="rv-chips">
            {set.users.map((u) => (
              <span className="rv-chip" key={u.login}>
                @{u.login}
                <button
                  type="button"
                  className="rv-x"
                  aria-label={`撤销 ${u.login}`}
                  disabled={busy}
                  onClick={() => void drop(u.login)}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
            {set.teams.map((t) => (
              <span className="rv-chip team" key={t.slug}>
                @{t.slug}
                <button
                  type="button"
                  className="rv-x"
                  aria-label={`撤销团队 ${t.slug}`}
                  disabled={busy}
                  onClick={() => void dropTeam(t.slug)}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="field" style={{ marginTop: 12 }}>
          <label>请人审核</label>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              className="input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (isCommitEnter(e) && query.trim()) void add(query)
              }}
              placeholder="输入 GitHub 用户名"
            />
            <button
              className="btn primary"
              style={{ flex: 'none', whiteSpace: 'nowrap' }}
              disabled={busy || !query.trim()}
              onClick={() => void add(query)}
            >
              添加
            </button>
          </div>
        </div>

        {filtered.length > 0 && (
          <div className="rv-list">
            {filtered.slice(0, 30).map((u) => (
              <button
                key={u.login}
                type="button"
                className="rv-row"
                disabled={busy}
                onClick={() => void add(u.login)}
              >
                <span className="rv-name">@{u.login}</span>
                <span className="rv-act">请求</span>
              </button>
            ))}
          </div>
        )}
        {collaborators !== null && collaborators.length === 0 && (
          <div className="hint" style={{ marginTop: 8 }}>
            读不到协作者列表（可能没有读权限），直接在上面输入用户名。
          </div>
        )}

        {done.length > 0 && (
          <>
            <div className="section-title" style={{ padding: '14px 0 6px' }}>
              已审核 · {done.length}
            </div>
            <div className="rv-list">
              {done.map((r) => (
                <div className="rv-row static" key={r.login}>
                  <span className="rv-name">@{r.login}</span>
                  <span className={`pill ${r.state === 'APPROVED' ? 'pill-open' : r.state === 'CHANGES_REQUESTED' ? 'pill-closed' : ''}`}>
                    {STATE_TEXT[r.state] ?? r.state}
                  </span>
                  <button
                    type="button"
                    className="linkbtn"
                    disabled={busy}
                    onClick={() => void reask(r.login)}
                  >
                    重新请求
                  </button>
                </div>
              ))}
            </div>
          </>
        )}

        <div className="hint" style={{ marginTop: 12 }}>
          只能请求仓库协作者。「重新请求」会再发一条通知，撤销只取消待审，不会撤销已投的票。
        </div>
      </div>
    </div>
  )
}
