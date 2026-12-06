import { useState } from 'react'
import { parseMarkdown } from '../lib/markdown'
import { safeLink, type Notice } from '../lib/notice'
import { MarkdownView } from './MarkdownView'
import { Icon } from './icons'

/**
 * 公告弹层。
 *
 * 一次只弹一条（最紧急那条），点「知道了」往后翻下一条。
 * 不做「一次列五条」：公告的用途是「一句话把人叫住」，
 * 堆成列表就变成了没人看的东西。
 *
 * critical 的按钮文案是「我知道了」而不是「不再提醒」——
 * 因为它的确不会被记住，下次启动还会出现。文案不能骗人。
 *
 * 正文走现有 Markdown 渲染（与自述同一套）：公告最常写的是
 * 「版本号 + 一句话 + 一个链接」，纯文本会把层次全抹平。
 * 渲染侧不给 onRoute：公告里的链接一律交给外部打开，
 * 不能让一段远程 JSON 把用户送进 App 任意页面。
 */
export function NoticeSheet(p: {
  notices: Notice[]
  onAck: (n: Notice) => void
  onDismissAll: () => void
  onOpenLink: (url: string) => void
}) {
  const [index, setIndex] = useState(0)
  const n = p.notices[Math.min(index, p.notices.length - 1)]
  const more = index < p.notices.length - 1
  if (!n) return null

  const levelText = n.level === 'critical' ? '必须知道' : n.level === 'warn' ? '注意' : '公告'
  const link = safeLink(n.link)

  function next() {
    p.onAck(n)
    if (more) setIndex(index + 1)
    else p.onDismissAll()
  }

  return (
    <div className="mask" onClick={p.onDismissAll}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className={`notice-badge ${n.level}`}>
          <Icon name={n.level === 'critical' ? 'warn' : n.level === 'warn' ? 'bell' : 'book'} size={12} />
          {levelText}
        </div>
        <h3>{n.title}</h3>
        <div className="sheet-sub">{more ? `还有 ${p.notices.length - index - 1} 条` : '来自应用的公告'}</div>
        <div className="notice-body">
          {n.body ? (
            <MarkdownView blocks={parseMarkdown(n.body)} onAnchor={() => undefined} />
          ) : (
            <div className="hint">（这条公告没有正文）</div>
          )}
        </div>
        {link && (
          <button className="btn ghost block" style={{ marginTop: 8 }} onClick={() => p.onOpenLink(link)}>
            <Icon name="external" size={14} />
            查看详情
          </button>
        )}
        <div className="btns">
          <button className="btn ghost" onClick={p.onDismissAll}>
            关闭
          </button>
          <button className={n.level === 'critical' ? 'btn' : 'btn primary'} onClick={next}>
            {n.level === 'critical' ? '我知道了' : more ? '知道了，下一条' : '知道了'}
          </button>
        </div>
        {n.level === 'critical' && (
          <div className="hint" style={{ marginTop: 8, textAlign: 'center' }}>
            这条不会永久关闭，下次打开还会出现。
          </div>
        )}
      </div>
    </div>
  )
}
