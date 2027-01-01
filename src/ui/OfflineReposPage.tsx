import { useMemo, useState } from 'react'
import {
  OFFLINE_STORAGE_KEY,
  offlineKey,
  offlineSize,
  searchOffline,
  type OfflineRepo,
} from '../lib/offline-repo'
import { formatBytes } from '../lib/format'
import { PageHeader } from './PageHeader'
import { Icon } from './icons'

/** 离线仓库清单：查看已保存的文件、全文搜索、删除 */
export function OfflineReposPage(p: {
  repos: Record<string, OfflineRepo>
  onDelete: (key: string) => void
  onBack: () => void
}) {
  const [query, setQuery] = useState('')
  const list = useMemo(() => Object.values(p.repos).sort((a, b) => b.savedAt - a.savedAt), [p.repos])
  const matches = useMemo(() => {
    if (!query.trim()) return []
    return list.flatMap((r) =>
      searchOffline(r, query).map((hit) => ({ repo: r, ...hit })),
    )
  }, [list, query])

  return (
    <>
      <PageHeader title="离线仓库" sub={`${list.length} 个已保存`} onBack={p.onBack} />
      <div className="page" style={{ marginTop: 0 }}>
        <div style={{ display: 'flex', gap: 8, margin: '8px 16px 0' }}>
          <input
            className="field-input"
            style={{ flex: 1, minWidth: 0 }}
            placeholder="在已保存文件里搜索…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        {query.trim() && (
          <div className="hint" style={{ padding: '6px 16px 0' }}>{matches.length} 处命中</div>
        )}
        {matches.map((m, i) => (
          <div className="row" key={`${m.repo.fullName}:${m.path}:${m.line}:${i}`}>
            <span className="row-main">
              <span className="row-l1"><span className="row-name mono ellipsis">{m.repo.fullName} · {m.path}:{m.line}</span></span>
              <span className="row-desc mono ellipsis">{m.text}</span>
            </span>
          </div>
        ))}
        {list.map((r) => {
          const key = offlineKey(r.fullName, r.branch)
          return (
            <div className="row" key={key}>
              <span className="row-ic"><Icon name="repo" size={15} /></span>
              <span className="row-main">
                <span className="row-l1"><span className="row-name mono ellipsis">{r.fullName}</span></span>
                <span className="row-meta">{r.branch} · {Object.keys(r.files).length} 个文件 · {formatBytes(offlineSize(r))}</span>
              </span>
              <button className="icon-btn" aria-label="删除离线副本" onClick={() => p.onDelete(key)}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          )
        })}
        {list.length === 0 && (
          <div className="empty"><b>还没有离线仓库</b>在仓库详情里点「保存离线副本」后可离线阅读已保存文件。</div>
        )}
        <div className="hint" style={{ padding: '8px 16px 24px' }}>
          存储键 {OFFLINE_STORAGE_KEY}；只保存已读文件，不下载整个仓库。
        </div>
      </div>
    </>
  )
}
