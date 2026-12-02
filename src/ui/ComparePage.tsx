import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { GitHubError, type GitHubClient } from '../lib/api'
import {
  COMPARE_COMMIT_CAP,
  COMPARE_FILE_CAP,
  asPullFiles,
  commitSubject,
  compareStats,
  compareSummary,
  compareTruncation,
} from '../lib/compare'
import { relTime } from '../lib/format'
import { shortSha } from '../lib/refs'
import type { CompareResult } from '../lib/types'
import { DiffView } from './DiffView'
import { PageHeader, PageState } from './PageHeader'
import { Icon } from './icons'

/**
 * 任意两个分支 / 标签的对比。
 *
 * GitHub 网页端的 `/compare` 一直是空白页，App 之前连入口都没有 ——
 * 想确认「这个分支到底比 main 多了什么」只能去网页。
 *
 * 只做只读：提交列表 + 文件 diff。合并、开 PR 都不在这里，
 * 那是写操作，需要用户明确点。
 */
export function ComparePage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  base: string
  head: string
  onBack: () => void
  /** 交换方向：路由要跟着换，返回栈里留着旧方向才对 */
  onSwap: () => void
  onOpenCommit: (sha: string) => void
  onToast: (s: string) => void
}) {
  const [data, setData] = useState<CompareResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  /**
   * 请求序号。交换方向时 base / head 一变就会重发，两个请求的耗时不一样，
   * 先发的慢请求回来会盖掉新方向的结果 —— 屏幕上就成了「A…B 的标题 + B…A 的内容」。
   */
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    if (!p.client) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    // 旧结果必须当场清掉：换方向后如果留着，新标题下面挂的是上一个方向的提交与 diff
    setData(null)
    try {
      const { data: d } = await p.client.compareRefs(p.owner, p.repo, p.base, p.head)
      if (mine !== seq.current) return
      setData(d ?? null)
    } catch (err) {
      if (mine !== seq.current) return
      const status = err instanceof GitHubError ? err.status : 0
      setError(
        status === 404
          ? 'GitHub 说这两个分支里至少有一个不存在，可能改名或删掉了'
          : (err as Error).message,
      )
    } finally {
      // 被新请求取代时不要放开 loading：那个请求还在跑
      if (mine === seq.current) setLoading(false)
    }
  }, [p.client, p.owner, p.repo, p.base, p.head])

  useEffect(() => {
    void load()
  }, [load])

  const stats = data ? compareStats(data) : null
  const files = useMemo(() => asPullFiles(data?.files), [data])
  const commits = data?.commits ?? []
  const cut = data ? compareTruncation(data) : { files: false, commits: false }

  return (
    <>
      <PageHeader
        title="对比"
        sub={`${p.base} … ${p.head}`}
        onBack={p.onBack}
        right={
          <button className="icon-btn" onClick={() => void load()} aria-label="刷新">
            <Icon name="refresh" size={17} />
          </button>
        }
      />

      <div className="page" style={{ marginTop: 0 }}>
        <div className="filebar">
          <span className="mono ellipsis">
            {p.base} … {p.head}
          </span>
          <button className="btn ghost tiny" onClick={p.onSwap}>
            <Icon name="refresh" size={12} />
            交换
          </button>
        </div>

        <PageState loading={loading} error={error} onRetry={() => void load()} />

        {data && stats && (
          <>
            <div className="detail-pills" style={{ padding: '10px 16px 0' }}>
              <span className={`pill${stats.ahead > 0 ? ' pill-open' : ''}`}>领先 {stats.ahead}</span>
              <span className="pill">落后 {stats.behind}</span>
              <span className="pill">{stats.commits} 个提交</span>
              <span className="pill">
                {cut.files ? `≥${COMPARE_FILE_CAP}` : stats.files} 个文件
              </span>
            </div>

            <div className="hint" style={{ padding: '8px 16px 0' }}>
              {compareSummary(data, p.base, p.head)}
            </div>

            {commits.length > 0 && (
              <>
                <div className="list-head">
                  <b>提交</b>
                  <span className="muted">
                    {cut.commits ? `${commits.length} / 共 ${stats.commits}` : commits.length}
                  </span>
                </div>
                {/* 提示必须放在列表开头：250 条之后没人滚得到 */}
                {cut.commits && (
                  <div className="hint" style={{ padding: '6px 16px 0' }}>
                    GitHub 一次最多返回 {COMPARE_COMMIT_CAP} 个提交，这里按时间倒序列出最近
                    {commits.length} 个；更早的提交要点进文件改动或网页看。
                  </div>
                )}
                <div className="rows">
                  {commits.map((c) => (
                    <div
                      key={c.sha}
                      role="button"
                      tabIndex={0}
                      className="row"
                      onClick={() => p.onOpenCommit(c.sha)}
                    >
                      <span className="row-ic">
                        <Icon name="clock" size={15} />
                      </span>
                      <span className="row-main">
                        <span className="row-l1">
                          <span className="row-name ellipsis">{commitSubject(c.commit.message)}</span>
                        </span>
                        <span className="row-meta">
                          <span className="mono">{shortSha(c.sha)}</span>
                          <span>{c.author?.login ?? c.commit.author?.name ?? '未知作者'}</span>
                          {c.commit.author?.date && <span>{relTime(c.commit.author.date)}</span>}
                        </span>
                      </span>
                      <Icon name="chevron" size={13} className="linkrow-arrow" />
                    </div>
                  ))}
                </div>
              </>
            )}

            {files.length > 0 && (
              <>
                <div className="list-head">
                  <b>文件改动</b>
                  <span className="muted">
                    {cut.files ? `${files.length} / 上限` : files.length}
                  </span>
                </div>
                {cut.files && (
                  <div className="hint" style={{ padding: '6px 16px 0' }}>
                    GitHub 单次最多返回 {COMPARE_FILE_CAP} 个文件，这一页只能看到前
                    {files.length} 个，剩下的不在响应里。
                  </div>
                )}
                <DiffView files={files} />
              </>
            )}

            {stats.commits === 0 && files.length === 0 && (
              <div className="empty">
                <b>没有差异</b>
                两个分支指向同一份内容，或者这个方向本来就没有新提交。
              </div>
            )}

            <div style={{ height: 20 }} />
          </>
        )}
      </div>
    </>
  )
}
