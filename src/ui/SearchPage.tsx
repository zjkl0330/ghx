import { useEffect, useState } from 'react'
import { useKeptState } from './useKept'
import type { GitHubClient } from '../lib/api'
import {
  SEARCH_KINDS,
  emptyQueryHint,
  normalizeUserTerm,
  searchCode,
  searchCommits,
  searchIssues,
  searchQuotaHint,
  searchUsers,
  highlightTerm,
  splitFullName,
  type SearchKind,
} from '../lib/search-ext'
import { relTime } from '../lib/format'
import { compactNumber } from '../lib/format'
import { SEARCH_SORTS, normalizeSearchSort, type SearchSort } from '../lib/search'
import { PageState } from './PageHeader'
import { PageHeader } from './PageHeader'
import { Icon } from './icons'
import { isCommitEnter } from '../lib/ime'
import type { KV } from '../lib/storage'
import {
  GUEST_SAVED_ID,
  SAVED_SEARCH_MAX,
  addSavedSearch,
  findSavedSearch,
  loadSavedSearches,
  removeSavedSearch,
  renameSavedSearch,
  saveSavedSearches,
  type SavedSearch,
} from '../lib/saved-search'

type Row =
  | { kind: 'repo'; full: string; title: string; sub: string; stars?: number }
  | { kind: 'code'; full: string; path: string; title: string }
  | { kind: 'commit'; full: string; sha: string; title: string; sub: string }
  | { kind: 'issue'; full: string; number: number; title: string; sub: string }
  | { kind: 'pull'; full: string; number: number; title: string; sub: string }
  | { kind: 'user'; login: string; title: string; sub: string; avatar?: string; badge?: string }

/** 搜索结果去重键：翻页时 GitHub 偶尔返回上一页末尾的同一条 */
function rowKey(r: Row): string {
  switch (r.kind) {
    case 'repo':
      return `repo:${r.full.toLowerCase()}`
    case 'code':
      return `code:${r.full.toLowerCase()}:${r.path}`
    case 'commit':
      return `commit:${r.full.toLowerCase()}:${r.sha}`
    case 'issue':
      return `issue:${r.full.toLowerCase()}:${r.number}`
    case 'pull':
      return `pull:${r.full.toLowerCase()}:${r.number}`
    case 'user':
      return `user:${r.login.toLowerCase()}`
  }
}

/**
 * 全局搜索：仓库 / 代码 / Issue / PR / 用户 / 提交。
 *
 * 不做输入即搜 —— 代码搜索 10 次/分钟的配额经不起边打边搜。
 * 必须点「搜索」或回车才发请求。
 *
 * `scope` 是「只在这个仓库里搜」。从仓库页进来时会带上，
 * 结果点进去直接打开那个文件 / 那次提交，而不是只回到仓库首页。
 */
export function SearchPage(p: {
  client: GitHubClient | null
  /** 没有令牌时不显示「代码」：GitHub 代码搜索必须登录 */
  disableCode?: boolean
  /** owner/repo；只搜这个仓库 */
  scope?: string
  /** 设备存储；缺省时保存的搜索只留在内存（本次会话） */
  kv?: KV | null
  /** 按令牌分开保存，切号不串 */
  tokenId?: string
  onBack: () => void
  onOpenRepo: (full: string) => void
  onOpenUser: (login: string) => void
  onOpenIssue: (owner: string, repo: string, n: number) => void
  onOpenPull?: (owner: string, repo: string, n: number) => void
  onOpenCode?: (owner: string, repo: string, path: string, find?: string) => void
  onOpenCommit?: (owner: string, repo: string, sha: string) => void
  onToast: (s: string) => void
}) {
  const scopeKinds = SEARCH_KINDS.filter((k) => k.key !== 'repos' && k.key !== 'users')
  /*
   * 搜过什么、搜到了什么，留在会话缓存里。
   *
   * 这一页是路由：点一条结果进去（仓库 / Issue / 文件），返回时整页重新挂载。
   * 只留「当前标签页」的话，退回来看见的是一个空搜索页 —— 和热门搜索那次
   * 「返回变成主页」是同一类问题。结果本身也留着：搜索接口有 10 次/分钟的配额，
   * 退回来不该白花一次；要新鲜的自己再点一次「搜索」。
   */
  const viewKey = `searchview:${p.scope ?? 'all'}`
  const [kind, setKind] = useKeptState<SearchKind>(
    `${viewKey}:kind`,
    p.scope && !p.disableCode ? 'code' : 'repos',
  )
  const [term, setTerm] = useKeptState(`${viewKey}:term`, '')
  const [rows, setRows] = useKeptState<Row[] | null>(`${viewKey}:rows`, null)
  const [total, setTotal] = useKeptState(`${viewKey}:total`, 0)
  const [page, setPage] = useKeptState(`${viewKey}:page`, 1)
  const [sort, setSort] = useKeptState<SearchSort>(`${viewKey}:sort`, 'best')
  const [lastRun, setLastRun] = useKeptState<{
    kind: SearchKind
    term: string
    sort: SearchSort
  } | null>(`${viewKey}:last`, null)
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [incomplete, setIncomplete] = useKeptState(`${viewKey}:incomplete`, false)

  /*
   * 无令牌模式仍保留「代码」标签：GitHub 代码搜索必须登录，标签直接消失
   * 会让用户以为功能被删了。切到该标签时明确说明，并清掉旧账号留下的结果。
   */
  useEffect(() => {
    if (p.disableCode && kind === 'code') {
      setRows(null)
      setTotal(0)
      setIncomplete(false)
      setLastRun(null)
      setError('代码搜索需要导入并校验 GitHub 令牌；当前是无令牌模式。')
    }
  }, [p.disableCode, kind])
  /**
   * 匿名接口不认 `repo:` 限定（带仓库限定的 Issue / PR / 提交搜索会 422），
   * 所以无令牌时把「只在某个仓库里搜」降级成全区搜索，并在页头说清楚。
   */
  const guestScoped = !!p.disableCode && !!p.scope
  const scope = guestScoped ? undefined : p.scope
  /** 头像取不到就退回首字母，避免列表里出现一排破图 */
  const [failedAvatars, setFailedAvatars] = useState<Record<string, boolean>>({})

  /* ------------------------------ 保存的搜索 ------------------------------ */
  const savedToken = p.tokenId ?? GUEST_SAVED_ID
  const [saved, setSaved] = useState<SavedSearch[]>([])
  const [savedManage, setSavedManage] = useState(false)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draftTerm, setDraftTerm] = useState('')

  useEffect(() => {
    let alive = true
    void loadSavedSearches(p.kv ?? null, savedToken).then((list) => {
      if (alive) setSaved(list)
    })
    return () => {
      alive = false
    }
  }, [p.kv, savedToken])

  function commitSaved(next: SavedSearch[]) {
    setSaved(next)
    void saveSavedSearches(p.kv ?? null, savedToken, next)
  }

  const currentSaved = lastRun ? findSavedSearch(saved, lastRun.kind, lastRun.term) : null

  function toggleSaveCurrent() {
    if (!lastRun) return
    if (currentSaved) {
      commitSaved(removeSavedSearch(saved, currentSaved.id))
      p.onToast('已取消保存')
      return
    }
    commitSaved(
      addSavedSearch(saved, { term: lastRun.term, kind: lastRun.kind, sort: lastRun.sort }),
    )
    p.onToast('已保存这次搜索')
  }

  function applySaved(s: SavedSearch) {
    const kk: SearchKind = SEARCH_KINDS.some((k) => k.key === s.kind)
      ? (s.kind as SearchKind)
      : 'repos'
    const ss = normalizeSearchSort(s.sort)
    setKind(kk)
    setTerm(s.term)
    if (kk === 'repos') setSort(ss)
    void run(kk, s.term, ss)
  }

  function startRename(s: SavedSearch) {
    setDraftId(s.id)
    setDraftTerm(s.term)
  }

  function commitRename() {
    if (!draftId) return
    const next = renameSavedSearch(saved, draftId, draftTerm)
    setDraftId(null)
    setDraftTerm('')
    if (next !== saved) commitSaved(next)
  }

  async function fetchPage(
    k: SearchKind,
    rawTerm: string,
    pageNo: number,
    sortNow: SearchSort,
  ): Promise<{ rows: Row[]; total: number; incomplete: boolean }> {
    if (!p.client) throw new Error('未连接令牌')
    const client = p.client
    const termBase = rawTerm.trim()

    const fetchOne = async (termArg: string) => {
      if (k === 'repos') {
        const r = await client.searchRepos(termArg, {
          perPage: 30,
          page: pageNo,
          fresh: true,
          sort: sortNow,
        })
        return {
          total: r.total,
          incomplete: false,
          rows: r.data.map<Row>((repo) => ({
            kind: 'repo',
            full: repo.full_name,
            title: repo.full_name,
            sub: repo.description ?? '没有简介',
            stars: repo.stargazers_count,
          })),
        }
      }
      if (k === 'code') {
        const r = await searchCode(client, termArg, { page: pageNo, fresh: true, repo: scope })
        return {
          total: r.total,
          incomplete: r.incomplete,
          rows: r.items.map<Row>((h) => ({
            kind: 'code',
            full: h.repository?.full_name ?? '',
            path: h.path,
            title: h.path,
          })),
        }
      }
      if (k === 'issues' || k === 'pulls') {
        const r = await searchIssues(client, termArg, k, {
          page: pageNo,
          fresh: true,
          repo: scope,
        })
        return {
          total: r.total,
          incomplete: r.incomplete,
          rows: r.items.map<Row>((i) => {
            const match = i.html_url
              ? /^https?:\/\/github\.com\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+/.exec(i.html_url)
              : null
            return {
              kind: k === 'pulls' ? 'pull' : 'issue',
              full: match?.[1] ?? '',
              number: i.number,
              title: i.title,
              sub: `${i.state === 'open' ? '开启' : '关闭'} · ${i.user?.login ?? ''} · ${relTime(i.updated_at)}`,
            }
          }),
        }
      }
      if (k === 'users') {
        const r = await searchUsers(client, termArg, { page: pageNo, fresh: true })
        return {
          total: r.total,
          incomplete: r.incomplete,
          rows: r.items.map<Row>((u) => ({
            kind: 'user',
            login: u.login,
            title: u.login,
            // 搜索接口只给 type，没有昵称与粉丝数；别在这里编一个「暂无」出来
            sub: u.type === 'Organization' ? '组织' : '用户',
            avatar: u.avatar_url,
            badge: u.type === 'Organization' ? '组织' : undefined,
          })),
        }
      }
      const r = await searchCommits(client, termArg, { page: pageNo, fresh: true, repo: scope })
      return {
        total: r.total,
        incomplete: r.incomplete,
        rows: r.items.map<Row>((c) => ({
          kind: 'commit',
          full: c.repository?.full_name ?? '',
          sha: c.sha,
          title: c.commit.message.split('\n')[0],
          sub: `${c.sha.slice(0, 7)} · ${relTime(c.commit.author?.date ?? '')}`,
        })),
      }
    }

    let out = await fetchOne(termBase)
    /*
     * 大小写兜底：GitHub 搜索本身不区分大小写，但个别代理/旧接口会对
     * 大写关键词返回 0。只在确实 0 结果时用小写重试一次，避免每次搜索翻倍。
     */
    const low = termBase.toLowerCase()
    if (out.total === 0 && low && low !== termBase) {
      const retry = await fetchOne(low)
      if (retry.total > 0) out = retry
    }
    return out
  }

  async function run(k: SearchKind = kind, t: string = term, sortOverride?: SearchSort) {
    if (!p.client) return
    if (k === 'code' && p.disableCode) {
      setRows(null)
      setTotal(0)
      setIncomplete(false)
      setLastRun(null)
      setError('代码搜索需要导入并校验 GitHub 令牌；当前是无令牌模式。')
      return
    }
    // 用户搜索去掉前导 @，否则「@zjkl0330」搜不到人
    const term2 = k === 'users' ? normalizeUserTerm(t) : t.trim()
    const hint = emptyQueryHint(k, term2)
    if (hint) {
      p.onToast(hint)
      return
    }
    const sortNow: SearchSort = k === 'repos' ? normalizeSearchSort(sortOverride ?? sort) : 'best'
    setLoading(true)
    setError(null)
    setMoreError(null)
    setRows(null)
    setPage(1)
    setLastRun(null)
    try {
      const out = await fetchPage(k, term2, 1, sortNow)
      setTotal(out.total)
      setIncomplete(out.incomplete)
      setRows(out.rows)
      setPage(1)
      setLastRun({ kind: k, term: term2, sort: sortNow })
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function loadMore() {
    if (!p.client || loading || loadingMore || !lastRun || rows === null) return
    const cap = Math.min(total, 1000)
    const nextPage = page + 1
    if (rows.length >= cap || nextPage * 30 > 1000) return
    setLoadingMore(true)
    setMoreError(null)
    try {
      const out = await fetchPage(lastRun.kind, lastRun.term, nextPage, lastRun.sort)
      setRows((prev) => {
        const cur = prev ?? []
        const seen = new Set(cur.map(rowKey))
        return [...cur, ...out.rows.filter((r) => !seen.has(rowKey(r)))]
      })
      setPage(nextPage)
      setTotal(out.total)
      setIncomplete(out.incomplete)
    } catch (err) {
      setMoreError((err as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  function openRow(r: Row) {
    if (r.kind === 'user') {
      p.onOpenUser(r.login)
      return
    }
    const parts = splitFullName(r.full) ?? splitFullName(scope ?? null)
    if (!parts) {
      p.onToast('这条结果没有仓库信息')
      return
    }
    if (r.kind === 'issue') {
      p.onOpenIssue(parts.owner, parts.repo, r.number)
      return
    }
    if (r.kind === 'pull') {
      if (p.onOpenPull) p.onOpenPull(parts.owner, parts.repo, r.number)
      else p.onOpenIssue(parts.owner, parts.repo, r.number)
      return
    }
    if (r.kind === 'code' && p.onOpenCode) {
      // 把关键词一起带过去：文件页打开就定位到第一处命中，省掉用户自己再查一遍
      p.onOpenCode(parts.owner, parts.repo, r.path, highlightTerm(term))
      return
    }
    if (r.kind === 'commit' && p.onOpenCommit) {
      p.onOpenCommit(parts.owner, parts.repo, r.sha)
      return
    }
    p.onOpenRepo(`${parts.owner}/${parts.repo}`)
  }

  const quota = searchQuotaHint(kind)
  // 无令牌也保留「代码」：点进去明确说明需要令牌，而不是把入口藏起来
  const kinds = scope ? scopeKinds : SEARCH_KINDS
  // 限定到仓库时不能搜「仓库」和「用户」，这两类收藏先不列出来
  const shownSaved = saved.filter((s) => kinds.some((k) => k.key === s.kind))

  return (
    <>
      <PageHeader
        title="搜索"
        sub={scope ? `仅 ${scope}` : 'GitHub 全区'}
        onBack={p.onBack}
      />

      <div className="page" style={{ marginTop: 0 }}>
        {scope && (
          <div className="scopebar">
            <Icon name="repo" size={13} />
            <span className="ellipsis">只在 {scope} 里搜</span>
          </div>
        )}
        {guestScoped && (
          <div className="scopebar">
            <Icon name="warn" size={13} />
            <span className="ellipsis">无令牌模式不能限定仓库搜索，已改为全区搜索</span>
          </div>
        )}

        <div className="search" style={{ margin: '4px 16px 0' }}>
          <Icon name="search" size={15} />
          <input
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (isCommitEnter(e)) void run()
            }}
            placeholder={
              scope
                ? '在这个仓库里找代码、Issue、提交'
                : '关键词，支持 language: stars:> user: topic: 等限定符'
            }
            autoFocus
          />
          <button className="btn ghost tiny" disabled={loading} onClick={() => void run()}>
            搜索
          </button>
        </div>

        <div className="chips">
          {kinds.map((k) => (
            <button
              key={k.key}
              className={`chip${kind === k.key ? ' on' : ''}`}
              onClick={() => {
                setKind(k.key)
                if (term.trim()) void run(k.key)
              }}
            >
              {k.label}
            </button>
          ))}
        </div>

        {kind === 'repos' && (
          <div className="chips" style={{ paddingTop: 0 }}>
            <span className="hint" style={{ alignSelf: 'center', marginRight: 2 }}>
              排序
            </span>
            {SEARCH_SORTS.map((s) => (
              <button
                key={s.key}
                className={`chip${sort === s.key ? ' on' : ''}`}
                onClick={() => {
                  setSort(s.key)
                  if (term.trim()) void run('repos', term, s.key)
                }}
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        {(saved.length > 0 || lastRun) && (
          <div className="search-log">
            <div className="search-log-head">
              <span>
                保存的搜索
                {saved.length > 0 ? ` ${saved.length}/${SAVED_SEARCH_MAX}` : ''}
              </span>
              <span>
                {lastRun && (
                  <button className="linkbtn" onClick={toggleSaveCurrent}>
                    {currentSaved ? '取消保存当前' : '保存当前搜索'}
                  </button>
                )}
                {saved.length > 0 && (
                  <button
                    className="linkbtn"
                    onClick={() => {
                      setSavedManage((v) => !v)
                      setDraftId(null)
                      setDraftTerm('')
                    }}
                  >
                    {savedManage ? '完成' : '管理'}
                  </button>
                )}
              </span>
            </div>
            {savedManage
              ? saved.map((s) => (
                  <div className="saved-row" key={s.id}>
                    {draftId === s.id ? (
                      <>
                        <input
                          value={draftTerm}
                          autoFocus
                          onChange={(e) => setDraftTerm(e.target.value)}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (isCommitEnter(e)) commitRename()
                            if (e.key === 'Escape') {
                              setDraftId(null)
                              setDraftTerm('')
                            }
                          }}
                        />
                        <button
                          className="linkbtn"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={commitRename}
                        >
                          保存
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="saved-term">{s.term}</span>
                        <button className="linkbtn" onClick={() => startRename(s)}>
                          改名
                        </button>
                        <button
                          className="linkbtn"
                          onClick={() => commitSaved(removeSavedSearch(saved, s.id))}
                        >
                          删除
                        </button>
                      </>
                    )}
                  </div>
                ))
              : shownSaved.length > 0 && (
                  <div className="chips" style={{ padding: '2px 16px 0' }}>
                    {shownSaved.map((s) => (
                      <button
                        key={s.id}
                        className="chip"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => applySaved(s)}
                      >
                        {s.term}
                      </button>
                    ))}
                  </div>
                )}
          </div>
        )}

        {quota && <div className="hint" style={{ padding: '0 16px 4px' }}>{quota}</div>}
        {kind !== 'code' && kind !== 'users' && (
          <div className="hint" style={{ padding: '0 16px 4px' }}>
            搜索不区分大小写；支持 language:、stars:&gt;、user:、topic:、in:readme 等 GitHub 限定符。
          </div>
        )}

        {rows !== null && (
          <div className="list-head">
            <span>
              {incomplete ? '约 ' : ''}
              {compactNumber(total)} 个结果{rows.length < total ? ` · 已加载 ${rows.length} 个` : ''}
            </span>
          </div>
        )}

        <PageState loading={loading} error={error} onRetry={() => void run()} />

        <div className="rows">
          {(rows ?? []).map((r, i) => (
            <div
              key={`${r.kind}-${i}`}
              role="button"
              tabIndex={0}
              className="row"
              onClick={() => openRow(r)}
            >
              {r.kind === 'user' ? (
                <span className="avatar" style={{ width: 28, height: 28 }}>
                  {r.avatar && !failedAvatars[r.login] ? (
                    <img
                      className="avatar-img"
                      src={r.avatar}
                      alt={r.login}
                      onError={() => setFailedAvatars((cur) => ({ ...cur, [r.login]: true }))}
                    />
                  ) : (
                    r.login.slice(0, 1).toUpperCase()
                  )}
                </span>
              ) : (
                <span className="file-ic">
                  <Icon
                    name={
                      r.kind === 'repo'
                        ? 'repo'
                        : r.kind === 'code'
                          ? 'file'
                          : r.kind === 'commit'
                            ? 'clock'
                            : r.kind === 'pull'
                              ? 'merge'
                              : 'issue'
                    }
                    size={16}
                  />
                </span>
              )}
              <span className="row-main">
                <span className="row-l1">
                  <span className="row-name ellipsis">{r.title}</span>
                  {r.kind === 'user' && r.badge && <span className="badge">{r.badge}</span>}
                </span>
                <span className="row-meta ellipsis">
                  {r.kind === 'repo'
                    ? r.sub
                    : r.kind === 'code'
                      ? r.full
                      : r.kind === 'commit'
                        ? r.sub
                        : r.kind === 'issue' || r.kind === 'pull'
                          ? `${r.full} #${r.number} · ${r.sub}`
                          : r.sub}
                </span>
              </span>
              {r.kind === 'repo' && r.stars !== undefined && (
                <span className="row-meta">{compactNumber(r.stars)} 星</span>
              )}
              {r.kind === 'user' && <Icon name="chevron" size={13} className="linkrow-arrow" />}
            </div>
          ))}
        </div>

        {rows !== null && rows.length === 0 && !loading && (
          <div className="empty">没有结果。换个关键词，或去掉限定条件。</div>
        )}

        {rows !== null &&
          rows.length > 0 &&
          !loading &&
          rows.length < Math.min(total, 1000) &&
          page * 30 < 1000 && (
            <button
              className="btn ghost block"
              style={{ marginTop: 10 }}
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore
                ? '加载中…'
                : moreError
                  ? `加载失败：${moreError}，点此重试`
                  : `加载更多（已有 ${rows.length} 个）`}
            </button>
          )}

        <div className="hint" style={{ padding: '12px 16px 24px' }}>
          代码搜索只搜默认分支，这是 GitHub 的限制。Issue 与 PR 分开搜，因为搜索接口会把两类混在一起。
          {' '}搜索默认不区分大小写；大写的 0 结果会再试一次小写。
          {scope ? '限定到仓库时无法搜「仓库」和「用户」这两类。' : ''}
        </div>
      </div>
    </>
  )
}
