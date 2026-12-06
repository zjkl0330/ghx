import { useRef, useState } from 'react'
import type { ApiClient } from '../lib/api'
import {
  REACTION_KINDS,
  addReaction,
  applyReaction,
  groupReactions,
  listReactions,
  reactionTargetKey,
  rememberReactionId,
  removeReaction,
  shouldFetchReactions,
  type ReactionContent,
  type ReactionGroup,
  type ReactionTarget,
  type ReactionsLoaded,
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
  /**
   * 拉过的凭据（宿主 + 账号），不是「拉过一次就永远不再拉」。
   *
   * 以前这里是个布尔 `loaded`：切账号后路由与组件树都没变（Issue 详情从
   * A 的 #5 换成 B 的 #5），React 复用同一个实例，布尔值仍是 true ——
   * 展开后显示的是 A 拉回来的计数，「我的」高亮也按 A 的名字算。
   * 现在换宿主或换号都会重新拉（见 `shouldFetchReactions`）。
   */
  const loaded = useRef<ReactionsLoaded | null>(null)
  /** 正在发的那一次：快速连点两下时 state 还没写回，不挡就会发两次 */
  const inflight = useRef(false)

  async function toggleOpen() {
    const next = !open
    setOpen(next)
    if (!next || !p.client || inflight.current) return
    if (!shouldFetchReactions(loaded.current, p.target, p.me)) return
    const target = reactionTargetKey(p.target)
    const me = p.me ?? null
    const stale = loaded.current !== null
    loaded.current = { target, me }
    inflight.current = true
    setLoading(true)
    // 换宿主时旧数据属于上一个 Issue：先清掉，别让人看到别人的计数一闪而过
    if (stale) setGroups(null)
    try {
      const list = await listReactions(p.client, p.target)
      // 期间又换了宿主 / 换了账号：这份结果已经过期，丢掉，别覆盖新的
      if (loaded.current?.target !== target || loaded.current?.me !== me) return
      setGroups(groupReactions(list, p.me))
    } catch (err) {
      // 失败不锁死，下次展开还能重试
      loaded.current = null
      setGroups([])
      p.onToast?.((err as Error).message)
    } finally {
      inflight.current = false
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
