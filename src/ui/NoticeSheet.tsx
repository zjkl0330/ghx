import { useState } from 'react'
import { parseMarkdown } from '../lib/markdown'
import { historyNotices, safeLink, type Notice, type NoticeLevel } from '../lib/notice'
import { MarkdownView } from './MarkdownView'
import { Icon } from './icons'

/**
 * 公告弹层。
 *
 * 一次只弹一条（最紧急那条），点「知道了」往后翻下一条。
 * 不做「一次列五条」：公告的用途是「一句话把人叫住」，
 * 堆成列表就变成了没人看的东西。
 *
 * 但「点掉就再也看不到」也不对：公告里常有「某版本起要重新导入令牌」
 * 这类过几天还要回查的信息。所以底部留一个「往期公告」入口，
 * 把这次拉到的**全部**条目（含已点掉、已过期的）按编号倒序列出来。
 * 列表仍不是默认视图 —— 默认还是那一条，历史是被主动打开的。
 *
 * critical 的按钮文案是「我知道了」而不是「不再提醒」——
 * 因为它的确不会被记住，下次启动还会出现。文案不能骗人。
 *
 * 正文走现有 Markdown 渲染（与自述同一套）：公告最常写的是
 * 「版本号 + 一句话 + 一个链接」，纯文本会把层次全抹平。
 * 渲染侧不给 onRoute：公告里的链接一律交给外部打开，
 * 不能让一段远程 JSON 把用户送进 App 任意页面。
 */

const LEVEL_TEXT: Record<NoticeLevel, string> = {
  critical: '必须知道',
  warn: '注意',
  info: '公告',
}

export function NoticeSheet(p: {
  /** 当前该弹的（已按版本、过期、已读过滤并排好序） */
  notices: Notice[]
  /**
   * 本次拉到的全部公告，用来翻往期。
   * 不传就只显示当前那几条 —— 老调用方不用改。
   */
  history?: Notice[]
  onAck: (n: Notice) => void
  onDismissAll: () => void
  onOpenLink: (url: string) => void
}) {
  const [index, setIndex] = useState(0)
  const [view, setView] = useState<'now' | 'history'>('now')
  /** 从往期列表点开的那一条；为空表示没在看历史详情 */
  const [picked, setPicked] = useState<Notice | null>(null)

  const past = historyNotices(p.history ?? p.notices)
  const n = picked ?? p.notices[Math.min(index, p.notices.length - 1)]
  const more = !picked && index < p.notices.length - 1
  const canHistory = past.length > p.notices.length

  if (view === 'history' && !picked) {
    return (
      <div className="mask" onClick={p.onDismissAll}>
        <div className="sheet" onClick={(e) => e.stopPropagation()}>
          <div className="grab" />
          <h3>往期公告</h3>
          <div className="sheet-sub">共 {past.length} 条 · 按编号倒序，新的在上</div>
          <div style={{ maxHeight: '52vh', overflowY: 'auto', marginTop: 10 }}>
            {past.map((item) => (
              <button
                key={item.id}
                className="linkrow"
                style={{ marginBottom: 8, width: '100%' }}
                onClick={() => setPicked(item)}
              >
                <span className="linkrow-main">
                  <b>{item.title}</b>
                  <i>{LEVEL_TEXT[item.level]}</i>
                </span>
              </button>
            ))}
          </div>
          <div className="btns">
            <button className="btn ghost block" onClick={() => setView('now')}>
              返回
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (!n) return null

  const levelText = LEVEL_TEXT[n.level]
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
        <div className="sheet-sub">
          {picked ? '往期公告' : more ? `还有 ${p.notices.length - index - 1} 条` : '来自应用的公告'}
        </div>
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
        {picked ? (
          <div className="btns">
            <button className="btn ghost" onClick={() => setPicked(null)}>
              返回列表
            </button>
            <button className="btn primary" onClick={p.onDismissAll}>
              关闭
            </button>
          </div>
        ) : (
          <>
            <div className="btns">
              <button className="btn ghost" onClick={p.onDismissAll}>
                关闭
              </button>
              <button className={n.level === 'critical' ? 'btn' : 'btn primary'} onClick={next}>
                {n.level === 'critical' ? '我知道了' : more ? '知道了，下一条' : '知道了'}
              </button>
            </div>
            {canHistory && (
              <button
                className="linkbtn"
                style={{ marginTop: 10, display: 'block', marginLeft: 'auto', marginRight: 'auto' }}
                onClick={() => setView('history')}
              >
                查看往期公告（{past.length} 条）
              </button>
            )}
            {n.level === 'critical' && (
              <div className="hint" style={{ marginTop: 8, textAlign: 'center' }}>
                这条不会永久关闭，下次打开还会出现。
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}
