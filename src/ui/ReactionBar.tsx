import { useRef, useState } from 'react'
import type { ApiClient } from '../lib/api'
import {
  REACTION_KINDS,
  addReaction,
  applyReaction,
  groupReactions,
  listReactions,
  rememberReactionId,
  removeReaction,
  type ReactionContent,
  type ReactionGroup,
  type ReactionTarget,
} from '../lib/reactions'

/**
 * 一行表情回应。
 *
 * 折叠时不打网络：一屏 20 条评论就是 20 次请求，光看一遍评论就能把小时配额烧掉一半。
 * 点开才拉，拉过一次就记住。
 *
 * 写操作乐观更新：点下去数字立刻变，失败再滚回去。表情失败的后果几乎为零，
 * 等一圈网络再变色反而更像「没点上」。
 *
 * `me` 拿不到时（未登录/多账号未激活）只读：能看计数，不能点——
 * 不知道「哪条是我的」就发不出 DELETE，点下去只会永远加不了取消。
 */
export function ReactionBar(p: {
  client: ApiClient | null
  target: ReactionTarget
  me?: string | null
  onToast?: (s: string) => void
  /** 手表端：胶囊再压一档 */
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [groups, setGroups] = useState<ReactionGroup[] | null>(null)
  const [busy, setBusy] = useState<ReactionContent | null>(null)
  const [loading, setLoading] = useState(false)
  /** 只拉一次。用 ref 而不是 groups：快速连点两下时 state 还没写回，会发两次 */
  const loaded = useRef(false)

  async function toggleOpen() {
    const next = !open
    setOpen(next)
    if (!next || loaded.current || !p.client) return
    loaded.current = true
    setLoading(true)
    try {
      setGroups(groupReactions(await listReactions(p.client, p.target), p.me))
    } catch (err) {
      // 失败不锁死，下次展开还能重试
      loaded.current = false
      setGroups([])
      p.onToast?.((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  async function pick(content: ReactionContent) {
    if (!p.client || busy || !groups) return
    const before = groups
    const had = before.find((g) => g.content === content)?.mine
    const adding = !had

    setGroups(applyReaction(before, content, adding ? 'add' : 'remove'))
    setBusy(content)
    try {
      if (adding) {
        const r = await addReaction(p.client, p.target, content)
        // 回填服务端 id，否则下一次点击还是「添加」
        if (r?.id) setGroups((cur) => rememberReactionId(cur ?? [], content, r.id))
      } else {
        await removeReaction(p.client, p.target, had)
      }
    } catch (err) {
      setGroups(before)
      p.onToast?.((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const canPick = !!p.client && !!p.me
  const shown = groups ?? []

  return (
    <div className={`rxwrap${p.compact ? ' compact' : ''}`}>
      <div className="reactions">
        {shown.map((g) => (
          <button
            key={g.content}
            type="button"
            className={`rx${g.mine ? ' on' : ''}`}
            title={g.label}
            aria-label={`${g.label}，${g.count} 个`}
            aria-pressed={!!g.mine}
            disabled={!canPick || !!busy}
            onClick={() => void pick(g.content)}
          >
            <span className="rx-e">{g.emoji}</span>
            <span className="rx-n">{g.count}</span>
          </button>
        ))}
        <button
          type="button"
          className={`rx rx-add${open ? ' on' : ''}`}
          aria-label="表情回应"
          aria-expanded={open}
          onClick={() => void toggleOpen()}
        >
          ☺
        </button>
      </div>

      {open && (
        <div className="rx-panel">
          {loading && <span className="rx-hint">正在读取…</span>}
          {!loading &&
            REACTION_KINDS.map((k) => {
              const g = shown.find((x) => x.content === k.content)
              return (
                <button
                  key={k.content}
                  type="button"
                  className={`rx${g?.mine ? ' on' : ''}`}
                  title={k.label}
                  aria-label={k.label}
                  aria-pressed={!!g?.mine}
                  disabled={!canPick || !!busy || !groups}
                  onClick={() => void pick(k.content)}
                >
                  <span className="rx-e">{k.emoji}</span>
                  {g ? <span className="rx-n">{g.count}</span> : null}
                </button>
              )
            })}
          {!canPick && <span className="rx-hint">读不到当前账号，只能看</span>}
        </div>
      )}
    </div>
  )
}
