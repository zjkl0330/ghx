import { useCallback, useEffect, useRef, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import {
  commitTitle,
  getCommit,
  listCommitsPage,
  mergeCommits,
  type CommitDetail,
  type CommitItem,
} from '../lib/code'
import type { PullFile } from '../lib/pulls'
import { relTime, shortDate } from '../lib/format'
import { DiffView } from './DiffView'
import { PageHeader, PageState } from './PageHeader'
import { addCommitComment, commitCommentFailure, listCommitComments, type CommitComment } from '../lib/commit-comments'
import { MarkdownView } from './MarkdownView'
import { parseMarkdown } from '../lib/markdown'
import type { LinkContext } from '../lib/mdlink'
import { Icon } from './icons'
import { useKeptScroll, useKeptState } from './useKept'

/** 提交历史。带 path 时就是「这个文件的历史」 */
export function CommitsPage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  path?: string
  ref?: string
  onBack: () => void
  onOpenCommit: (sha: string) => void
}) {
  /*
   * 列表与「下一页」都留在会话缓存里（`useKeptState`）。
   *
   * 这页有个很强的用法：翻几页 → 点开一条看 diff → 返回。
   * 之前返回是**重新挂载**，list 回到空、next 回到 null，于是重新拉第 1 页：
   * 翻了 3 页才找到的提交，回来只剩 30 条，还得再翻一遍。
   * key 带上 owner/repo/path/ref，换个仓库或换个路径不会串。
   */
  const key = `commits:${p.owner}/${p.repo}:${p.ref ?? ''}:${p.path ?? ''}`
  const [list, setList] = useKeptState<CommitItem[]>(`${key}:list`, [])
  /** 下一页页码；null 表示已经到底 */
  const [next, setNext] = useKeptState<number | null>(`${key}:next`, null)
  const scrollRef = useKeptScroll<HTMLDivElement>(key)
  const [loading, setLoading] = useState(list.length === 0)
  const [more, setMore] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (silent = false) => {
      if (!p.client) {
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      setMoreError(null)
      try {
        // 刷新一律回到第 1 页：用户点刷新是想要「最新的」，不是想接着往下翻
        const res = await listCommitsPage(p.client, p.owner, p.repo, {
          path: p.path,
          ref: p.ref,
          fresh: silent,
        })
        setList(res.items)
        setNext(res.next)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    [p.client, p.owner, p.repo, p.path, p.ref],
  )

  const loadMore = useCallback(async () => {
    if (!p.client || next === null || more) return
    setMore(true)
    setMoreError(null)
    try {
      const res = await listCommitsPage(p.client, p.owner, p.repo, {
        path: p.path,
        ref: p.ref,
        page: next,
      })
      setList((prev) => mergeCommits(prev, res.items))
      setNext(res.next)
    } catch (err) {
      setMoreError((err as Error).message)
    } finally {
      setMore(false)
    }
  }, [p.client, p.owner, p.repo, p.path, p.ref, next, more])

  /*
   * 首屏：缓存里有就直接用，不再打一次网络。
   *
   * `booted` 是「这一挂载已经做过决定」的闩，不是「拉过」的标记 ——
   * 从详情返回时组件会重新挂载，闩重置，于是又走一遍这个判断：
   * 这时 list 已经从缓存读回来了，直接不拉。用户点右上角刷新才真的重拉。
   */
  const booted = useRef(false)
  useEffect(() => {
    if (booted.current) return
    booted.current = true
    if (list.length > 0) return
    void load()
  }, [load, list.length])

  return (
    <div className="page" ref={scrollRef}>
      <PageHeader
        title={p.path ? '文件历史' : '提交历史'}
        sub={p.path ? `${p.owner}/${p.repo} · ${p.path}` : `${p.owner}/${p.repo}`}
        onBack={p.onBack}
        right={
          <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
            <Icon name="refresh" size={16} />
          </button>
        }
      />

      <PageState
        loading={loading && list.length === 0}
        error={error}
        onRetry={() => void load()}
        empty={!loading && list.length === 0 ? '这个分支还没有提交记录' : undefined}
        loadingText="正在读取提交…"
      />

      <div className="clist">
        {list.map((c) => {
          const title = commitTitle(c.commit.message)
          const who = c.author?.login ?? c.commit.author?.name ?? '未知'
          const when = c.commit.author?.date
          return (
            <button className="commit-item" key={c.sha} onClick={() => p.onOpenCommit(c.sha)}>
              <span className="commit-line1">
                <span className="commit-title ellipsis">{title}</span>
                <code className="mono">{c.sha.slice(0, 7)}</code>
              </span>
              <span className="commit-line2">
                {who}
                {when && <span> · {shortDate(when)}（{relTime(when)}）</span>}
              </span>
            </button>
          )
        })}
      </div>

      {list.length > 0 && (
        <div className="more-wrap">
          {moreError && (
            <div className="warnbox" style={{ marginBottom: 10 }}>
              <Icon name="warn" size={14} />
              <span>翻页失败：{moreError}</span>
              <button className="warn-retry" onClick={() => void loadMore()}>
                重试
              </button>
            </div>
          )}
          {next !== null ? (
            <button className="btn ghost block" onClick={() => void loadMore()} disabled={more}>
              {more ? <span className="spin" style={{ width: 12, height: 12 }} /> : <Icon name="chevron" size={14} />}
              {more ? '正在加载…' : `加载更早的提交（已有 ${list.length} 条）`}
            </button>
          ) : (
            <div className="hint" style={{ textAlign: 'center' }}>
              已到最早一条，共 {list.length} 条
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/** 单次提交：提交信息 + 改动文件 + diff + 评论 */
export function CommitPage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  sha: string
  me?: string | null
  mirror?: string
  onBack: () => void
  onToast?: (s: string) => void
  onOpenUser?: (login: string) => void
}) {
  const [detail, setDetail] = useState<CommitDetail | null>(null)
  const [comments, setComments] = useState<CommitComment[]>([])
  const [draft, setDraft] = useState('')
  const [cBusy, setCBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const linkCtx: LinkContext = {
    owner: p.owner,
    repo: p.repo,
    branch: p.sha,
    basePath: '',
    mirror: p.mirror ?? '',
  }

  const load = useCallback(async () => {
    if (!p.client) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const [d, cs] = await Promise.all([
        getCommit(p.client, p.owner, p.repo, p.sha),
        // 评论失败不影响看 diff：403/404 都可能，评论是附带信息
        listCommitComments(p.client, p.owner, p.repo, p.sha).catch(() => [] as CommitComment[]),
      ])
      setDetail(d)
      setComments(cs)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [p.client, p.owner, p.repo, p.sha])

  async function sendComment() {
    const body = draft.trim()
    if (!body || !p.client || cBusy) return
    setCBusy(true)
    try {
      const c = await addCommitComment(p.client, p.owner, p.repo, p.sha, body)
      setComments((prev) => [...prev, c])
      setDraft('')
      p.onToast?.('评论已发送')
    } catch (err) {
      const e = err as { status?: number; body?: unknown; message?: string }
      p.onToast?.(e.status ? commitCommentFailure(e.status, e.body) : (e.message ?? '发送失败'))
    } finally {
      setCBusy(false)
    }
  }

  useEffect(() => {
    void load()
  }, [load])

  // getCommit 的 files 少一个 changes 字段，补齐后才能喂给 DiffView
  const files: PullFile[] = (detail?.files ?? []).map((f) => ({
    filename: f.filename,
    status: f.status as PullFile['status'],
    additions: f.additions,
    deletions: f.deletions,
    changes: f.additions + f.deletions,
    patch: f.patch,
  }))

  const message = detail?.commit.message ?? ''
  const lines = message.split('\n')
  const title = commitTitle(message)
  const body = lines.slice(1).join('\n').trim()

  return (
    <div className="page">
      <PageHeader title={p.sha.slice(0, 7)} sub={`${p.owner}/${p.repo}`} onBack={p.onBack} />

      <PageState
        loading={loading && !detail}
        error={error}
        onRetry={() => void load()}
        loadingText="正在读取提交…"
      />

      {detail && (
        <>
          <div className="commit-head">
            <div className="commit-subject">{title}</div>
            {body && <pre className="commit-body">{body}</pre>}
            <div className="commit-meta">
              {detail.author?.login ? `@${detail.author.login}` : detail.commit.author?.name ?? '未知'}
              {detail.commit.author?.date && ` · ${shortDate(detail.commit.author.date)}`}
              {detail.stats && (
                <span className="diff-stat" style={{ marginLeft: 'auto' }}>
                  <b className="add">+{detail.stats.additions}</b>
                  <b className="del">−{detail.stats.deletions}</b>
                </span>
              )}
            </div>
          </div>

          {files.length === 0 ? (
            <div className="empty">这次提交没有文件改动（可能是合并提交）。</div>
          ) : (
            <>
              <div className="section-title" style={{ padding: '0 16px' }}>
                改动 · {files.length} 个文件
              </div>
              <DiffView files={files} />
            </>
          )}

          <div className="section-title" style={{ padding: '14px 16px 6px' }}>
            评论 · {comments.length}
          </div>
          {comments.length === 0 && (
            <div className="muted" style={{ padding: '0 16px 8px' }}>
              还没有人评论这条提交
            </div>
          )}
          {comments.map((c) => (
            <div className="comment" key={c.id}>
              <div className="comment-head">
                {c.user?.login && p.onOpenUser ? (
                  <button className="user-link" onClick={() => p.onOpenUser?.(c.user!.login)}>
                    <b>{c.user.login}</b>
                  </button>
                ) : (
                  <b>{c.user?.login ?? '未知'}</b>
                )}
                <span>{relTime(c.created_at)}</span>
              </div>
              <div className="comment-body">
                {c.body.trim() ? (
                  <MarkdownView
                    blocks={parseMarkdown(c.body, { maxBlocks: 120 })}
                    mirror={p.mirror}
                    ctx={linkCtx}
                  />
                ) : (
                  <span className="muted">（空评论）</span>
                )}
              </div>
            </div>
          ))}

          <div className="comment-form">
            <textarea
              className="textarea"
              rows={3}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="评论这条提交…（支持 Markdown）"
            />
            <div className="btnrow" style={{ marginTop: 8 }}>
              <button
                className="btn primary"
                disabled={cBusy || !draft.trim()}
                onClick={() => void sendComment()}
              >
                <Icon name="chat" size={14} />
                发送
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
