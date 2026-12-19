import type { LocalStar } from '../lib/local-stars'
import type { Repo } from '../lib/types'
import { Icon } from './icons'

/**
 * 无令牌模式的「星标」页。
 *
 * GitHub 匿名接口不能 star，所以这里列的是本机收藏；条目只是仓库快照，
 * 点进去仍然走公开仓库页。取消收藏只改本地，不会碰 GitHub。
 */
export function LocalStarsPage(p: {
  items: LocalStar[]
  onOpenRepo: (r: Repo) => void
  onUnstar: (r: Repo) => void
}) {
  return (
    <div className="page" style={{ marginTop: 0 }}>
      <div className="topbar">
        <b style={{ fontSize: 15 }}>本地收藏</b>
        <span className="who-meta">{p.items.length} 个 · 只存本机</span>
      </div>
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
