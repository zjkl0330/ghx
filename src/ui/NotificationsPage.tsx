import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { mergeInboxes, combinedUnread, type CombinedThread } from '../lib/combined-inbox'
import type { GitHubClient } from '../lib/api'
import {
  canUseNotifications,
  filterThreads,
  getThreadSubscription,
  groupByRepo,
  listNotifications,
  markAllRead,
  markThreadDone,
  markThreadRead,
  notificationsUnsupportedHint,
  setThreadSubscription,
  reasonText,
  subjectMeta,
  subjectTarget,
  type NotificationThread,
  type ThreadSubscription,
} from '../lib/notifications'
import { relTime } from '../lib/format'
import { decideNotifSwipe } from '../lib/notif-gesture'
import { UndoQueue, type UndoEntry } from '../lib/undo-queue'
import { PageHeader, PageState } from './PageHeader'
import { Icon } from './icons'

/**
 * 收件箱的快速筛选。
 *
 * reason 有十几种，但需要分开处理的就这四类：点我名的、等我审的、派给我的、
 * CI 出结果的。其余（subscribed / author / state_change…）混在一起看就够了。
 * 「提及我」必须同时收 mention 与 team_mention —— GitHub 把 @团队 单列了一个原因，
 * 只按 mention 筛会漏掉一半 @。
 */
const REASON_FILTERS = [
  { key: 'mention', label: '提及我', reasons: ['mention', 'team_mention'] },
  { key: 'review_requested', label: '待审核', reasons: ['review_requested'] },
  { key: 'assign', label: '指派给我', reasons: ['assign'] },
  { key: 'ci_activity', label: 'CI', reasons: ['ci_activity'] },
] as const

type ReasonKey = (typeof REASON_FILTERS)[number]['key']

/**
 * 通知收件箱。
 *
 * 用 ETag 条件请求：没新通知时服务端回 304，界面显示「没有新通知」而不是转圈。
 * fine-grained 令牌直接不给进，把原因写在空态里。
 */
export function NotificationsPage(p: {
  client: GitHubClient | null
  scopes: string[]
  tokenKind: 'classic' | 'fine-grained'
  onBack: () => void
  onOpen: (t: NotificationThread) => void
  onToast: (s: string) => void
  /** 未读数变化时回传给底栏角标 */
  onUnread: (n: number) => void
  /**
   * 外部要求重拉的信号。
   * 直读面板里「标记完成」是 App 侧发起的，本页不知道，靠这个计数变化触发重拉。
   */
  reloadKey?: number
  /** 多账号合并收件箱：不传则退回上面的单账号 client */
  accounts?: Array<{ id: string; label: string; client: GitHubClient | null; supported: boolean }>
}) {
  const [items, setItems] = useState<CombinedThread[]>([])
  const [accountFilter, setAccountFilter] = useState<string | null>(null)
  const [inboxErrors, setInboxErrors] = useState<Array<{ label: string; error: string }>>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notModified, setNotModified] = useState(false)
  const [unreadOnly, setUnreadOnly] = useState(true)
  /** null = 不按原因筛。只作用于当前这 50 条，接口本身不支持按 reason 过滤 */
  const [reason, setReason] = useState<ReasonKey | null>(null)
  const [busy, setBusy] = useState(false)
  /** 展开订阅设置的那条通知 id（同一时间只开一条，避免整屏都是面板） */
  const [subFor, setSubFor] = useState<string | null>(null)
  const [subState, setSubState] = useState<Record<string, ThreadSubscription>>({})
  /** 多选模式：选中若干条后批量标记完成 / 已读 */
  const [selectMode, setSelectMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  /** 行内滑动的视觉位移，松手归零 */
  const [swiping, setSwiping] = useState<{ id: string; dx: number } | null>(null)
  /** 短时撤销（右滑完成 / 左滑已读 / 批量完成） */
  const [undoEntry, setUndoEntry] = useState<UndoEntry | null>(null)
  const undoRef = useRef<UndoQueue | null>(null)
  if (!undoRef.current) undoRef.current = new UndoQueue(5000, () => setUndoEntry(null))
  const swipeStart = useRef<{ id: string; x: number; y: number; t: number } | null>(null)

  const combined = !!p.accounts && p.accounts.length > 0
  const supported = combined || canUseNotifications(p.scopes, p.tokenKind)

  const load = useCallback(
    async (silent = false) => {
      if (combined) {
        if (!silent) setLoading(true)
        setError(null)
        const results = await Promise.all(
          (p.accounts ?? []).map(async (a) => {
            if (!a.client || !a.supported) return { accountId: a.id, label: a.label, error: a.supported ? '账号未连接' : '令牌不支持通知' }
            try {
              const r = await listNotifications(a.client, { fresh: true, conditional: silent })
              return { accountId: a.id, label: a.label, items: r.items }
            } catch (err) {
              return { accountId: a.id, label: a.label, error: (err as Error).message }
            }
          }),
        )
        const merged = mergeInboxes(results)
        setInboxErrors(merged.errors)
        if (!silent || merged.items.length > 0 || merged.errors.length > 0) {
          setItems(merged.items)
          p.onUnread(combinedUnread(merged.items))
        }
        setNotModified(false)
        setLoading(false)
        return
      }
      if (!p.client || !supported) {
        setLoading(false)
        return
      }
      if (!silent) setLoading(true)
      setError(null)
      try {
        const r = await listNotifications(p.client, { fresh: true, conditional: silent })
        setNotModified(r.notModified)
        if (!r.notModified) {
          setItems(r.items.map((thread) => ({ accountId: p.accounts?.[0]?.id ?? '', label: '', thread })))
          p.onUnread(combinedUnread(r.items.map((thread) => ({ accountId: '', label: '', thread }))))
        }
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    // onUnread 可能每次渲染都变，故意不入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.client, supported, combined, p.accounts],
  )

  useEffect(() => {
    void load()
  }, [load])

  // 直读面板标记完成后由 App 加一，这里静默重拉一次，列表立刻少一条
  useEffect(() => {
    if (p.reloadKey === undefined || p.reloadKey === 0) return
    void load(true)
    // 只在信号变化时跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.reloadKey])

  /** 点铃铛先拉一次真实状态：默认假定「已订阅」会把没订阅的人越点越错 */
  async function openSub(t: CombinedThread) {
    if (subFor === t.thread.id) {
      setSubFor(null)
      return
    }
    setSubFor(t.thread.id)
    if (subState[t.thread.id]) return
    try {
      const c = clientOf(t.accountId)
      if (!c) return
      const s = await getThreadSubscription(c, t.thread.id)
      setSubState((cur) => ({ ...cur, [t.thread.id]: s }))
    } catch (err) {
      p.onToast((err as Error).message)
      setSubFor(null)
    }
  }

  async function toggleSub(t: CombinedThread) {
    const cur = subState[t.thread.id]
    const c = clientOf(t.accountId)
    if (!cur || !c) return
    const next = !cur.subscribed
    await act(async () => {
      await setThreadSubscription(c, t.thread.id, next)
      setSubState((s) => ({ ...s, [t.thread.id]: { ...cur, subscribed: next, ignored: false } }))
    }, next ? '已订阅这条' : '已取消订阅这条')
  }

  async function act(fn: () => Promise<unknown>, ok: string) {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      p.onToast(ok)
      await load(true)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function clientOf(accountId: string): GitHubClient | null {
    if (combined) return p.accounts?.find((a) => a.id === accountId)?.client ?? null
    return p.client
  }

  /** 记录一条可撤销操作：持久撤销队列只留最后一条，失败由 toast 告知 */
  function rememberUndo(label: string, undo: () => Promise<void>) {
    undoRef.current?.push({ label, undo })
    setUndoEntry(undoRef.current?.get() ?? null)
  }

  /** 右滑完成 / 左滑切换已读；乐观更新本地列表，再发请求并在失败时回滚 */
  async function swipeAction(t: CombinedThread, action: 'done' | 'read') {
    const c = clientOf(t.accountId)
    if (busy || !c) return
    setBusy(true)
    const before = items
    if (action === 'done') {
      setItems((cur) => cur.filter((x) => !(x.accountId === t.accountId && x.thread.id === t.thread.id)))
      p.onUnread(combinedUnread(items.filter((x) => !(x.accountId === t.accountId && x.thread.id === t.thread.id))))
    } else {
      const nextUnread = !t.thread.unread
      setItems((cur) => cur.map((x) => ((x.accountId === t.accountId && x.thread.id === t.thread.id) ? { ...x, thread: { ...x.thread, unread: nextUnread } } : x)))
      p.onUnread(combinedUnread(items.map((x) => ((x.accountId === t.accountId && x.thread.id === t.thread.id) ? { ...x, thread: { ...x.thread, unread: nextUnread } } : x))))
    }
    try {
      if (action === 'done') {
        await markThreadDone(c, t.thread.id)
        rememberUndo('标记完成', async () => {
          // GitHub 没有恢复已完成通知的接口：撤销只能提示用户去网页重新打开
          throw new Error('GitHub 不支持恢复已完成通知，请到网页的「已完成」里找回')
        })
        p.onToast('已标记完成（可从末尾「撤销」查看说明）')
      } else {
        if (t.thread.unread) await markThreadRead(c, t.thread.id)
        else {
          // 标未读：PATCH 只能标已读，这里用 subscription 重新订阅触发，失败则只改本地
          await setThreadSubscription(c, t.thread.id, true)
        }
        p.onToast(t.thread.unread ? '已标记已读' : '已标记未读')
        rememberUndo(t.thread.unread ? '标记已读' : '标记未读', async () => {
          if (t.thread.unread) await setThreadSubscription(c!, t.thread.id, true)
          else await markThreadRead(c!, t.thread.id)
          setItems(before)
          p.onUnread(combinedUnread(before))
        })
      }
    } catch (err) {
      setItems(before)
      p.onUnread(combinedUnread(before))
      p.onToast((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  function toggleSelected(id: string) {
    setSelected((cur) => {
      const next = new Set(cur)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function batchDone() {
    if (selected.size === 0 || busy) return
    const rows = items.filter((x) => selected.has(x.thread.id))
    setBusy(true)
    const before = items
    setItems((cur) => cur.filter((x) => !selected.has(x.thread.id)))
    p.onUnread(combinedUnread(items.filter((x) => !selected.has(x.thread.id))))
    let failed = 0
    for (const row of rows) {
      try {
        const c = clientOf(row.accountId)
        if (!c) throw new Error('账号未连接')
        await markThreadDone(c, row.thread.id)
      } catch {
        failed += 1
      }
    }
    if (failed > 0) setItems(before)
    setSelected(new Set())
    setSelectMode(false)
    setBusy(false)
    p.onToast(failed > 0 ? `${failed} 条完成失败，列表已恢复` : `已标记完成 ${rows.length} 条`)
  }

  async function batchRead() {
    if (selected.size === 0 || busy) return
    const rows = items.filter((x) => selected.has(x.thread.id))
    setBusy(true)
    let failed = 0
    for (const row of rows) {
      try {
        const c = clientOf(row.accountId)
        if (!c) throw new Error('账号未连接')
        await markThreadRead(c, row.thread.id)
      } catch {
        failed += 1
      }
    }
    setItems((cur) => cur.map((x) => (selected.has(x.thread.id) ? { ...x, thread: { ...x.thread, unread: false } } : x)))
    p.onUnread(combinedUnread(items.map((x) => (selected.has(x.thread.id) ? { ...x, thread: { ...x.thread, unread: false } } : x))))
    setSelected(new Set())
    setSelectMode(false)
    setBusy(false)
    p.onToast(failed > 0 ? `${failed} 条标记失败` : `已标记已读 ${rows.length} 条`)
  }

  function onRowTouchStart(t: CombinedThread, e: React.TouchEvent) {
    if (selectMode || busy || e.touches.length !== 1) return
    const touch = e.touches[0]
    swipeStart.current = { id: t.thread.id, x: touch.clientX, y: touch.clientY, t: e.timeStamp }
  }

  function onRowTouchMove(e: React.TouchEvent) {
    const s = swipeStart.current
    if (!s || e.touches.length !== 1) return
    const touch = e.touches[0]
    const dx = touch.clientX - s.x
    const dy = touch.clientY - s.y
    if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.3) return
    // 锁定为横向手势：阻止页面滚动与全局页签滑动
    if (e.cancelable) e.preventDefault()
    e.stopPropagation()
    setSwiping({ id: s.id, dx: Math.max(-140, Math.min(140, dx)) })
  }

  function onRowTouchEnd(t: CombinedThread, e: React.TouchEvent) {
    const s = swipeStart.current
    swipeStart.current = null
    setSwiping(null)
    if (!s || s.id !== t.thread.id || e.changedTouches.length === 0) return
    const touch = e.changedTouches[0]
    const action = decideNotifSwipe({
      dx: touch.clientX - s.x,
      dy: touch.clientY - s.y,
      ms: e.timeStamp - s.t,
    })
    if (!action) return
    // 吃掉手势后紧随的 click，避免顺手点开详情
    lastSwipeAt.current = performance.now()
    void swipeAction(t, action)
  }
  const lastSwipeAt = useRef(0)

  const picked = REASON_FILTERS.find((f) => f.key === reason) ?? null
  const accountShown = accountFilter ? items.filter((x) => x.accountId === accountFilter) : items
  const shown = filterThreads(accountShown.map((x) => x.thread), { unreadOnly, reasons: picked?.reasons })
  const shownSet = new Set(shown.map((t) => t.id))
  const shownRows = accountShown.filter((x) => shownSet.has(x.thread.id))
  const groups = groupByRepo(shown)
  const unread = combinedUnread(items)

  if (!supported) {
    return (
      <>
        <PageHeader title="通知" sub="当前令牌不支持" onBack={p.onBack} />
        <div className="page" style={{ marginTop: 0 }}>
          <div className="empty">
            <b>这个令牌用不了通知接口</b>
            {notificationsUnsupportedHint()}
          </div>
        </div>
      </>
    )
  }

  return (
    <>
      <PageHeader
        title="通知"
        sub={unread > 0 ? `${unread} 条未读` : notModified ? '没有新通知' : '全部已读'}
        onBack={p.onBack}
        right={
          <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
            <Icon name="refresh" size={17} />
          </button>
        }
        action={{
          label: '全标已读',
          icon: 'check',
          disabled: busy || unread === 0,
          onClick: () => void act(() => markAllRead(p.client!), '已全部标记为已读'),
        }}
      />

      {selectMode && (
        <div className="multi-head" style={{ padding: '8px 16px 0' }}>
          <span className="multi-count">已选 {selected.size} 条</span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="btn ghost tiny" disabled={busy || selected.size === 0} onClick={() => void batchRead()}>
              标记已读
            </button>
            <button className="btn ghost tiny" disabled={busy || selected.size === 0} onClick={() => void batchDone()}>
              标记完成
            </button>
            <button
              className="btn ghost tiny"
              onClick={() => {
                setSelectMode(false)
                setSelected(new Set())
              }}
            >
              取消
            </button>
          </div>
        </div>
      )}

      {undoEntry && (
        <div className="dlbar" style={{ margin: '8px 16px 0' }}>
          <span className="dlbar-main">{undoEntry.label}</span>
          <button
            className="dlbar-act"
            onClick={() =>
              void undoRef.current?.run().catch((err: Error) => p.onToast(err.message))
            }
          >
            撤销
          </button>
        </div>
      )}

      <div className="page" style={{ marginTop: 0 }}>
        <div className="seg" style={{ margin: '8px 16px 0' }}>
          <button className={unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(true)}>
            未读 {unread > 0 ? `· ${unread}` : ''}
          </button>
          <button className={!unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(false)}>
            全部
          </button>
        </div>

        {combined && (p.accounts?.length ?? 0) > 1 && (
          <div className="chips reason-chips">
            <button className={`chip${accountFilter === null ? ' on' : ''}`} onClick={() => setAccountFilter(null)}>
              全部账号
            </button>
            {(p.accounts ?? []).map((a) => (
              <button
                key={a.id}
                className={`chip${accountFilter === a.id ? ' on' : ''}`}
                onClick={() => setAccountFilter(accountFilter === a.id ? null : a.id)}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}

        {inboxErrors.length > 0 && (
          <div className="warnbox" style={{ margin: '8px 16px 0' }}>
            {inboxErrors.map((e) => `${e.label}：${e.error}`).join('；')}
          </div>
        )}

        {/* 有通知才显示原因筛选：空收件箱上再摆一排 0 是噪声 */}
        {items.length > 0 && (
          <div className="chips reason-chips">
            <button className={`chip${reason === null ? ' on' : ''}`} onClick={() => setReason(null)}>
              全部原因
            </button>
            {REASON_FILTERS.map((f) => {
              const n = filterThreads(accountShown.map((x) => x.thread), { unreadOnly, reasons: f.reasons }).length
              return (
                <button
                  key={f.key}
                  className={`chip${reason === f.key ? ' on' : ''}`}
                  // 再点一次同一颗就取消，省一个「全部原因」的来回
                  onClick={() => setReason(reason === f.key ? null : f.key)}
                >
                  {f.label}
                  {n > 0 && <em className="chip-n">{n}</em>}
                </button>
              )
            })}
          </div>
        )}

        <PageState
          loading={loading && items.length === 0}
          error={error}
          onRetry={() => void load()}
          empty={
            shown.length === 0
              ? picked
                ? `没有「${picked.label}」的通知`
                : unreadOnly
                  ? '没有未读通知'
                  : '收件箱是空的'
              : undefined
          }
        />

        {groups.map((g) => (
          <div key={g.repo} className="notif-group">
            <div className="list-head">
              <span className="mono ellipsis">{g.repo}</span>
              <span className="muted">{g.threads.length}</span>
            </div>
            {g.threads.map((t) => {
              const row = shownRows.find((x) => x.thread.id === t.id)
              if (!row) return null
              const meta = subjectMeta(t.subject.type)
              const sub = subState[t.id]
              const client = clientOf(row.accountId)
              return (
                <Fragment key={`${row.accountId}:${t.id}`}>
                <div
                  className={`row notif-row${t.unread ? ' unread' : ''}`}
                  style={
                    swiping?.id === t.id
                      ? { transform: `translateX(${swiping.dx}px)`, transition: 'none' }
                      : undefined
                  }
                >
                  {selectMode && (
                    <button
                      className={`multi-box${selected.has(t.id) ? ' on' : ''}`}
                      aria-label={selected.has(t.id) ? '取消选择' : '选择'}
                      onClick={() => toggleSelected(t.id)}
                    >
                      {selected.has(t.id) && <Icon name="check" size={11} />}
                    </button>
                  )}
                  <span className="file-ic">
                    <Icon name={meta.icon} size={16} />
                  </span>
                  <div
                    className="row-main"
                    role="button"
                    tabIndex={0}
                    onTouchStart={(e) => onRowTouchStart(row, e)}
                    onTouchMove={onRowTouchMove}
                    onTouchEnd={(e) => onRowTouchEnd(row, e)}
                    onClick={() => {
                      if (performance.now() - lastSwipeAt.current < 400) return
                      if (selectMode) {
                        toggleSelected(t.id)
                        return
                      }
                      if (t.unread && client) void act(() => markThreadRead(client, t.id), '已标记已读')
                      p.onOpen(t)
                    }}
                  >
                    <span className="row-l1">
                      <span className="row-name ellipsis">{t.subject.title}</span>
                    </span>
                    <span className="row-meta">
                      {combined && row.label ? `${row.label} · ` : ''}
                      {meta.label} · {reasonText(t.reason)} · {relTime(t.updated_at)}
                    </span>
                  </div>
                  <button
                    className="icon-btn"
                    aria-label={subFor === t.id ? '收起订阅设置' : '订阅设置'}
                    aria-expanded={subFor === t.id}
                    disabled={busy || !client}
                    onClick={() => void openSub(row)}
                  >
                    <Icon name="bell" size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="标记完成"
                    disabled={busy || !client}
                    onClick={() => void act(async () => {
                      if (client) await markThreadDone(client, t.id)
                      setItems((cur) => cur.filter((x) => !(x.accountId === row.accountId && x.thread.id === t.id)))
                      p.onUnread(combinedUnread(items.filter((x) => !(x.accountId === row.accountId && x.thread.id === t.id))))
                    }, '已移出收件箱')}
                  >
                    <Icon name="check" size={16} />
                  </button>
                </div>

                {subFor === t.id && (
                  <div className="labelpick">
                    {!sub ? (
                      <div className="muted">正在读取订阅状态…</div>
                    ) : (
                      <>
                        <div className="hint" style={{ marginTop: 0 }}>
                          {sub.ignored
                            ? '这条已被静音（Ignored），不会再有新提醒。'
                            : sub.subscribed
                              ? '已订阅：这条有新回复就会进收件箱。'
                              : '未订阅：新回复不会进你的收件箱。'}
                        </div>
                        <div className="chips" style={{ padding: 0, marginTop: 6 }}>
                          <button
                            className={`chip${sub.subscribed ? ' on' : ''}`}
                            disabled={busy}
                            onClick={() => void toggleSub(row)}
                          >
                            {sub.subscribed ? '取消订阅' : '订阅这条'}
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
                </Fragment>
              )
            })}
          </div>
        ))}

        <div className="hint" style={{ padding: '4px 16px 24px' }}>
          右滑标记完成、左滑切换已读；长按或点「多选」可批量处理。
          标记完成（✓）会让这条通知不再出现在收件箱里，等同于网页上的 Done；
          铃铛只管这一条要不要继续提醒。点标题会跳到对应的 Issue / PR。
        </div>
        {!selectMode && items.length > 0 && (
          <div style={{ padding: '0 16px 12px' }}>
            <button className="btn ghost block" onClick={() => setSelectMode(true)}>
              多选通知
            </button>
          </div>
        )}
      </div>
    </>
  )
}

/** 通知目标 → 该压哪条路由。App 里直接用，避免两边各写一份判断 */
export function targetRoute(t: NotificationThread) {
  const target = subjectTarget(t)
  if (!target) return null
  if (target.kind === 'issue' && target.number) {
    return { kind: 'issue' as const, owner: target.owner, repo: target.repo, number: target.number }
  }
  if (target.kind === 'pull' && target.number) {
    return { kind: 'pull' as const, owner: target.owner, repo: target.repo, number: target.number }
  }
  return { kind: 'repo' as const, owner: target.owner, repo: target.repo, tab: 'code' as const }
}
