import { useCallback, useEffect, useMemo, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { avatarSources } from '../lib/apkstore'
import type { Repo, Stargazer } from '../lib/types'
import { Icon } from './icons'
import { useKeptScroll, useKeptState } from './useKept'

interface Props {
  repo: Repo
  client: GitHubClient | null
  login: string | null
  onClose: () => void
  onOpenUser: (login: string) => void
  onToast: (msg: string) => void
}

/** 一页 40 个，最多翻 3 页。GitHub 这个端点一次最多 100，但手机上没人一屏看 100 个 */
const PER_PAGE = 40
const MAX_PAGES = 3

/**
 * 头像多源回退。
 *
 * avatars.githubusercontent.com 在国内经常整站不通，直接 `<img src>` 就是一排灰点。
 * 复用商店那套「原图 → 镜像域名 → 公共代理」的候选表，逐个试，全挂就退回首字母。
 */
function StarAvatar({ url, login }: { url?: string; login: string }) {
  const sources = useMemo(() => avatarSources(url ?? ''), [url])
  const [i, setI] = useState(0)
  const src = sources[i]
  if (!src || i >= sources.length) {
    return <span className="avatar avatar-sm">{(login || '?').charAt(0).toUpperCase()}</span>
  }
  return (
    <img
      className="avatar avatar-sm avatar-img"
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      onError={() => setI((n) => n + 1)}
    />
  )
}

export function StargazersSheet(p: Props) {
  /*
   * 退到详情再点回来时先拿上次的列表顶住，同时后台重拉。
   * key 带 full_name：换个仓库不能串到上一个的 star 列表。
   */
  const [rows, setRows] = useKeptState<Stargazer[]>(`stargazers:list:${p.repo.full_name}`, [])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(rows.length === 0)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const scrollRef = useKeptScroll<HTMLDivElement>(`stargazers:scroll:${p.repo.full_name}`)

  const load = useCallback(
    async (next: number) => {
      if (!p.client) return
      if (next === 1) setLoading(rows.length === 0)
      else setMore(true)
      setError(null)
      try {
        const { data } = await p.client.listStargazers(p.repo.owner, p.repo.name, next, PER_PAGE)
        setRows((prev) => {
          if (next === 1) return data
          const seen = new Set(prev.map((u) => u.login))
          return [...prev, ...data.filter((u) => !seen.has(u.login))]
        })
        setPage(next)
      } catch (err) {
        const e = err as { status?: number; message?: string }
        setError(
          e.status === 401
            ? '这个端点必须带令牌才能看（GitHub 对 star 列表强制认证）。请先添加令牌。'
            : (e.message ?? '读取失败'),
        )
      } finally {
        setLoading(false)
        setMore(false)
      }
    },
    [p.client, p.repo.owner, p.repo.name, rows.length, setRows],
  )

  useEffect(() => {
    void load(1)
    // 只在换仓库时重拉；load 随 rows.length 变化，不能进依赖，否则每加一页就重头来
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.repo.full_name, p.client])

  const canMore = rows.length > 0 && rows.length % PER_PAGE === 0 && page < MAX_PAGES

  return (
    <div className="mask" onClick={p.onClose}>
      <div className="sheet" ref={scrollRef} onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="sheet-head" style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3>Star 列表</h3>
            <div className="sheet-sub">
              {p.repo.full_name} · 共 {p.repo.stargazers_count} 个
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

        {loading && rows.length === 0 && <div className="hint">正在读取…</div>}

        {!loading && rows.length === 0 && !error && (
          <div className="hint" style={{ padding: '8px 0' }}>
            这个仓库还没有被 star。
          </div>
        )}

        <div className="mini-list">
          {rows.map((u) => (
            <button className="fork-row" key={u.login} onClick={() => p.onOpenUser(u.login)}>
              <StarAvatar url={u.avatar_url} login={u.login} />
              <span className="mini-main">
                <span className="mini-title ellipsis">
                  {u.login}
                  {p.login && u.login.toLowerCase() === p.login.toLowerCase() && (
                    <span className="badge" style={{ marginLeft: 6 }}>
                      你
                    </span>
                  )}
                </span>
                {u.type === 'Organization' && <span className="mini-sub">组织</span>}
              </span>
              <Icon name="chevron" size={12} className="act-arrow" />
            </button>
          ))}
        </div>

        {canMore && (
          <button
            className="btn ghost block"
            style={{ marginTop: 10 }}
            disabled={more}
            onClick={() => void load(page + 1)}
          >
            {more ? '读取中…' : `再加载 ${PER_PAGE} 个`}
          </button>
        )}

        {rows.length > 0 && !canMore && rows.length < p.repo.stargazers_count && (
          <div className="hint" style={{ marginTop: 10 }}>
            先显示前 {rows.length} 个。GitHub 的 star 列表只能按页翻，没有「跳到底」——
            完整名单去仓库主页的 Stargazers。
          </div>
        )}
      </div>
    </div>
  )
}
