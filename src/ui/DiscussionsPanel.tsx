import { useEffect, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { queryRepoDiscussions, type DiscussionItem } from '../lib/graphql'
import { Icon } from './icons'

/**
 * 仓库「讨论」页签。
 *
 * REST 没有仓库级 Discussions，只能走 GraphQL。所以这里的状态有三种，不是两种：
 * 「加载失败 / 这个账号拿不到」必须和「真的没有讨论」分开说 ——
 * 看成同一种空列表，用户会以为仓库里没人讨论。
 *
 * 条目点开走系统浏览器：App 里没有讨论详情页，硬造一个只能显示标题，
 * 不如把正文、嵌套回复、采纳标记都交给 GitHub 网页。
 */
export function DiscussionsPanel(p: {
  client: GitHubClient | null
  owner: string
  repo: string
  onOpenExternal: (url: string) => void
}) {
  const [items, setItems] = useState<DiscussionItem[]>([])
  const [state, setState] = useState<'loading' | 'ok' | 'unavailable'>('loading')

  useEffect(() => {
    let alive = true
    setState('loading')
    setItems([])
    void (async () => {
      if (!p.client) {
        if (alive) setState('unavailable')
        return
      }
      const list = await queryRepoDiscussions(p.client, `${p.owner}/${p.repo}`)
      if (!alive) return
      if (list === null) {
        setState('unavailable')
        return
      }
      setItems(list)
      setState('ok')
    })()
    return () => {
      alive = false
    }
  }, [p.client, p.owner, p.repo])

  if (state === 'loading') {
    return <div className="hint" style={{ padding: 16 }}>正在读取讨论…</div>
  }

  if (state === 'unavailable') {
    return (
      <div className="hint" style={{ padding: 16 }}>
        这个账号拿不到讨论列表（需要 GraphQL 通道）。GitHub 的讨论只能通过 GraphQL 读取，
        REST 没有对应端点；令牌被限流或端点不可达时也会这样。
      </div>
    )
  }

  if (items.length === 0) {
    return <div className="hint" style={{ padding: 16 }}>这个仓库还没有讨论</div>
  }

  return (
    <div className="rows">
      {items.map((d) => (
        <div className="row" key={d.number}>
          <button
            className="row-hit"
            onClick={() =>
              p.onOpenExternal(`https://github.com/${p.owner}/${p.repo}/discussions/${d.number}`)
            }
          >
            <span className="row-l1">
              <span className="row-name ellipsis">{d.title || '（没有标题）'}</span>
              {d.answered && <span className="badge">已解答</span>}
            </span>
            <span className="row-meta">
              {d.category && <span>{d.category}</span>}
              <span>#{d.number}</span>
              {d.author && <span>{d.author}</span>}
              {d.createdAt && <span>{d.createdAt.slice(0, 10)}</span>}
            </span>
          </button>
          <Icon name="external" size={13} className="linkrow-arrow" />
        </div>
      ))}
    </div>
  )
}
