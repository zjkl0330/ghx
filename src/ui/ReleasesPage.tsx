import { useCallback, useEffect, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { compactNumber } from '../lib/format'
import { asArray } from '../lib/as-array'
import { releaseDate, releaseTitle, sortReleases, totalDownloads } from '../lib/releases'
import type { Release } from '../lib/types'
import { PageState } from './PageHeader'
import { Icon } from './icons'

const PAGE = 20

/**
 * 仓库主页的「发行版」页签。
 *
 * 之前只有详情面板里能看发行版，从仓库页要点两下才找得到 —— 发版多的仓库，
 * 版本号和更新时间是最常被查的一栏。
 *
 * 这里只做「看得见」：列表、预发布 / 草稿标、附件数、累计下载。
 * 展开正文、创建、编辑、删附件仍然交给原来的 `ReleasesSheet` —— 那套逻辑
 * 已经带翻译与审计，抄一份必然两处各自长歪。
 */
export function ReleasesPage(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  /** 外部写完数据后加一，强制重新拉 */
  reloadKey: number
  /** 打开完整面板；带 tag 时面板会直接展开那一条 */
  onOpen: (tag?: string) => void
  onToast: (s: string) => void
}) {
  const [list, setList] = useState<Release[]>([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!p.client) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const { data } = await p.client.listReleases(p.owner, p.repo, 1, PAGE)
      setList(sortReleases(asArray<Release>(data)))
      setPage(1)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [p.client, p.owner, p.repo])

  useEffect(() => {
    void load()
  }, [load, p.reloadKey])

  async function loadMore() {
    if (!p.client || more) return
    setMore(true)
    try {
      const next = page + 1
      const { data } = await p.client.listReleases(p.owner, p.repo, next, PAGE)
      setList((cur) => {
        const seen = new Set(cur.map((r) => r.id))
        return sortReleases([...cur, ...asArray<Release>(data).filter((r) => !seen.has(r.id))])
      })
      setPage(next)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setMore(false)
    }
  }

  const hasMore = list.length > 0 && list.length % PAGE === 0

  return (
    <>
      <div className="filebar">
        <span className="mono ellipsis">
          {list.length > 0 ? `${list.length} 个发行版` : '发行版'}
        </span>
        <button className="btn ghost tiny" onClick={() => p.onOpen()}>
          管理
        </button>
      </div>

      <PageState
        loading={loading && list.length === 0}
        error={error}
        onRetry={() => void load()}
        empty={!loading && !error && list.length === 0 ? '这个仓库还没发过发行版' : undefined}
      />

      <div className="rows">
        {list.map((r) => (
          <div
            key={r.id}
            role="button"
            tabIndex={0}
            className="row"
            onClick={() => p.onOpen(r.tag_name)}
          >
            <span className="row-ic">
              <Icon name="tag" size={15} />
            </span>
            <span className="row-main">
              <span className="row-l1">
                <span className="row-name ellipsis">{releaseTitle(r)}</span>
                {r.prerelease && <span className="badge">预发布</span>}
                {r.draft && <span className="badge">草稿</span>}
              </span>
              <span className="row-meta">
                <span className="mono">{r.tag_name}</span>
                <span>{releaseDate(r)}</span>
                {r.assets.length > 0 && <span>{r.assets.length} 个附件</span>}
                {totalDownloads(r.assets) > 0 && (
                  <span>↓ {compactNumber(totalDownloads(r.assets))}</span>
                )}
              </span>
            </span>
            <Icon name="chevron" size={13} className="linkrow-arrow" />
          </div>
        ))}
      </div>

      {hasMore && (
        <button
          className="btn ghost"
          style={{ margin: '12px 16px 8px', width: 'calc(100% - 32px)' }}
          disabled={more}
          onClick={() => void loadMore()}
        >
          {more ? '正在加载…' : '加载更多发行版'}
        </button>
      )}

      {!loading && list.length === 0 && !error && (
        <div className="hint" style={{ padding: '4px 16px 24px' }}>
          点右上「管理」可以新建发行版、上传附件；有推送权限才会成功。
        </div>
      )}
    </>
  )
}
