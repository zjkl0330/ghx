import { useCallback, useEffect, useState } from 'react'
import { filterFeed, type FeedItem, type FeedKind } from '../lib/home-feed'
import { relTime } from '../lib/format'
import { PageHeader, PageState } from './PageHeader'
import { Icon } from './icons'

const KINDS: Array<{ key: FeedKind | 'all'; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'push', label: '推送' },
  { key: 'pr', label: 'PR' },
  { key: 'issue', label: 'Issue' },
  { key: 'release', label: '发行版' },
  { key: 'star', label: 'Star' },
]

/** 关注的人 / 仓库动态流：只用当前账号的 events，不占额外后端 */
export function HomeFeedPage(p: {
  loadEvents: () => Promise<FeedItem[]>
  onBack: () => void
  onOpen: (item: FeedItem) => void
}) {
  const [items, setItems] = useState<FeedItem[]>([])
  const [kind, setKind] = useState<FeedKind | 'all'>('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setItems(await p.loadEvents())
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
    // loadEvents 每次渲染都是新函数，故意不入依赖，只初次与手动刷新时拉
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const shown = filterFeed(items, kind)
  return (
    <>
      <PageHeader title="动态" sub={`${items.length} 条最近事件`} onBack={p.onBack} right={
        <button className="icon-btn" onClick={() => void load()} aria-label="刷新"><Icon name="refresh" size={17} /></button>
      } />
      <div className="page" style={{ marginTop: 0 }}>
        <div className="chips reason-chips">
          {KINDS.map((k) => (
            <button key={k.key} className={`chip${kind === k.key ? ' on' : ''}`} onClick={() => setKind(k.key)}>
              {k.label}
            </button>
          ))}
        </div>
        <PageState loading={loading} error={error} onRetry={() => void load()} empty={shown.length === 0 ? '最近没有这类动态' : undefined} />
        {shown.map((it) => (
          <button key={it.id} className="row" onClick={() => p.onOpen(it)}>
            <span className="row-ic"><Icon name={it.kind === 'release' ? 'tag' : it.kind === 'star' ? 'star' : 'repo'} size={14} /></span>
            <span className="row-main">
              <span className="row-l1"><span className="row-name ellipsis">{it.repo}</span></span>
              <span className="row-desc ellipsis">{it.text}</span>
              <span className="row-meta">{relTime(it.at)}</span>
            </span>
          </button>
        ))}
        <div className="hint" style={{ padding: '8px 16px 24px' }}>
          GitHub 只保留最近 300 条 / 90 天事件。
        </div>
      </div>
    </>
  )
}
