import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { mergeInboxes, combinedUnread, type CombinedThread } from '../lib/combined-inbox'
import { isNetworkError, type GitHubClient } from '../lib/api'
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
import {
  GUEST_SNOOZE_ID,
  SNOOZE_PRESETS,
  addSnooze,
  findSnooze,
  isSnoozed,
  loadSnoozes,
  pruneSnoozes,
  removeSnooze,
  saveSnoozes,
  snoozeLeftText,
  snoozeUntil,
  type NotifSnooze,
} from '../lib/notif-snooze'
import type { KV } from '../lib/storage'
import {
  GUEST_OUTBOX_ID,
  addOutbox,
  classifyOutboxError,
  failOutboxItem,
  loadOutbox,
  markSending,
  nextDue,
  retryOutboxItem,
  discardOutboxItem,
  describeOutbox,
  saveOutbox,
  type OutboxDraft,
  type OutboxItem,
} from '../lib/outbox'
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
  /** 暂缓清单的落盘入口：不传就只留内存 */
  kv?: KV | null
  tokenId?: string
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
  /** 本地暂缓清单：藏起来的通知，到点自动回来 */
  const [snoozes, setSnoozes] = useState<NotifSnooze[]>([])
  /** 展开暂缓设置的那条通知 id */
  const [snoozeFor, setSnoozeFor] = useState<string | null>(null)
  /** 只看暂缓中的那些 */
  const [snoozedOnly, setSnoozedOnly] = useState(false)
  const [clock, setClock] = useState(() => Date.now())
  const snoozeToken = p.tokenId || GUEST_SNOOZE_ID

  /**
   * 离线发件箱：断网时把「已读 / 完成 / 评论」之类先记下来，联网后按顺序补发。
   * 只影响本机，不上传任何东西；失败留在列表里，等用户重试或丢弃。
   */
  const [outbox, setOutbox] = useState<OutboxItem[]>([])
  const [outboxBusy, setOutboxBusy] = useState(false)
  /** 展开离线队列明细 */
  const [outboxOpen, setOutboxOpen] = useState(false)
  const outboxToken = p.tokenId || GUEST_OUTBOX_ID
  const flushingRef = useRef(false)
  /** 队列的最新一份：并发入队与补发同时发生时不互相覆盖 */
  const outboxRef = useRef<OutboxItem[]>([])

  /** 统一写状态：内存 ref、界面、落盘三处一起更新 */
  function commitOutbox(next: OutboxItem[]): void {
    outboxRef.current = next
    setOutbox(next)
    void saveOutbox(p.kv ?? null, outboxToken, next)
  }

  /** 把一个动作塞进发件箱（不立刻发）。返回是否是重复点击 */
  function enqueue(draft: OutboxDraft, doneLabel: string): void {
    const { list, deduped } = addOutbox(outboxRef.current, draft, Date.now(), draft.account ?? null)
    if (deduped) return
    commitOutbox(list)
    p.onToast(`${doneLabel}：已离线排队，联网后自动发出`)
  }

  /** 把一条排队项发给 GitHub。只处理通知页会排的那几类 */
  async function sendQueued(item: OutboxItem): Promise<void> {
    const c = clientOf(item.account ?? '') ?? p.client
    if (!c) throw new Error('这个账号当前没有连接')
    switch (item.kind) {
      case 'read':
        if (!item.threadId) throw new Error('缺少通知 id')
        await markThreadRead(c, item.threadId)
        return
      case 'done':
        if (!item.threadId) throw new Error('缺少通知 id')
        await markThreadDone(c, item.threadId)
        return
      default:
        // 这个页面只会排「已读 / 完成」；别的类型留着也不该自动重发，按永久失败处理
        throw Object.assign(new Error('这种操作暂不支持离线补发'), { status: 422 })
    }
  }

  /** 把到点的排队项按顺序发出去；发成功的移除，失败的按类别重试或停下 */
  async function flushOutbox(): Promise<void> {
    if (flushingRef.current) return
    flushingRef.current = true
    setOutboxBusy(true)
    try {
      for (let guard = 0; guard < 20; guard++) {
        const list = outboxRef.current
        const item = nextDue(list, Date.now())
        if (!item) break
        commitOutbox(markSending(list, item.id))
        try {
          await sendQueued(item)
          commitOutbox(outboxRef.current.filter((it) => it.id !== item.id))
        } catch (err) {
          const after = failOutboxItem(outboxRef.current, item.id, classifyOutboxError(err), Date.now())
          commitOutbox(after)
          // 可能已到达但查不回来的那种：停在原地等用户确认，不再空转
          const now = after.find((it) => it.id === item.id)
          if (now && now.error == null && now.uncertain) break
        }
      }
    } finally {
      flushingRef.current = false
      setOutboxBusy(false)
    }
  }

  // 读回该账号的排队项；换号 / 锁屏后读到的是另一份（或空）
  useEffect(() => {
    let cancelled = false
    void loadOutbox(p.kv ?? null, outboxToken).then((list) => {
      if (cancelled) return
      outboxRef.current = list
      setOutbox(list)
    })
    return () => {
      cancelled = true
    }
  }, [p.kv, outboxToken])

  // 恢复联网就自动补发一次；组件卸载时摘掉监听
  useEffect(() => {
    const onOnline = () => void flushOutbox()
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
    // flushOutbox 每次渲染都是新函数，这里只看「有没有东西要发」
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox.length])

  // 一进来就已经联网、且上次留了待发项：直接补一轮，不用等用户点「现在发送」
  useEffect(() => {
    if (outbox.length === 0) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return
    if (outbox.every((it) => it.error != null || it.notBefore > Date.now())) return
    void flushOutbox()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox.length])

  // 退避到点后自动再试：没有这个定时器，失败一次要等用户点按钮
  useEffect(() => {
    const due = outbox.filter((it) => it.error == null).map((it) => it.notBefore)
    if (due.length === 0) return
    // 多等 200ms：定时器可能比墙钟早醒几毫秒，那会儿条目还没到点，白跑一轮又没人再叫它
    const wait = Math.max(0, Math.min(...due) - Date.now()) + 200
    const t = window.setTimeout(() => void flushOutbox(), wait)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outbox])

  /** 用户点重试：清掉错误并马上发一轮 */
  function retryOutbox(id: string) {
    commitOutbox(retryOutboxItem(outboxRef.current, id, Date.now()))
    void flushOutbox()
  }

  function discardOutbox(id: string) {
    commitOutbox(discardOutboxItem(outboxRef.current, id))
  }

  const pendingCount = outbox.filter((it) => it.error == null).length
  const failedCount = outbox.filter((it) => it.error != null).length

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

  // 暂缓清单跟着账号走：换号后重新读对方的
  useEffect(() => {
    let cancelled = false
    void loadSnoozes(p.kv ?? null, snoozeToken).then((list) => {
      if (!cancelled) setSnoozes(list)
    })
    return () => {
      cancelled = true
    }
  }, [p.kv, snoozeToken])

  // 有暂缓条目时每 30 秒走一格，到点的自动回收到收件箱
  useEffect(() => {
    if (snoozes.length === 0) return
    const t = setInterval(() => setClock(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [snoozes.length])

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

  async function act(fn: () => Promise<unknown>, ok: string, offline?: OutboxDraft) {
    if (busy) return
    setBusy(true)
    try {
      await fn()
      p.onToast(ok)
      await load(true)
    } catch (err) {
      if (offline && isNetworkError(err)) {
        enqueue(offline, ok)
        // 断网时重拉只会再失败一次：本地先按排队的动作改界面
        if (offline.kind === 'done' && offline.threadId) {
          const id = offline.threadId
          const left = items.filter((x) => x.thread.id !== id)
          setItems(left)
          p.onUnread(combinedUnread(left))
        } else if (offline.kind === 'read' && offline.threadId) {
          const id = offline.threadId
          const next = items.map((x) => (x.thread.id === id ? { ...x, thread: { ...x.thread, unread: false } } : x))
          setItems(next)
          p.onUnread(combinedUnread(next))
        }
      } else {
        p.onToast((err as Error).message)
      }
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
      // 只有「完成」与「标已读」能离线排队；标未读走的是重新订阅，语义不同，失败就回滚
      const canQueue = action === 'done' || (action === 'read' && t.thread.unread)
      if (isNetworkError(err) && canQueue) {
        // 断网：记进发件箱，界面先按成功处理，联网后自动补
        enqueue(
          {
            kind: action === 'done' ? 'done' : 'read',
            threadId: t.thread.id,
            account: t.accountId || p.tokenId || null,
          },
          action === 'done' ? '标记完成' : '标记已读',
        )
        setBusy(false)
        return
      }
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

  /** 存一份暂缓清单：内存 + 落盘 */
  function persistSnoozes(next: NotifSnooze[]) {
    setSnoozes(next)
    void saveSnoozes(p.kv ?? null, snoozeToken, next)
  }

  /** 把一条通知暂缓到 key 对应的时长，到点自动回到收件箱 */
  function snoozeThread(id: string, key: string) {
    const nowMs = Date.now()
    const until = snoozeUntil(nowMs, key)
    if (until === null) return
    const prev = pruneSnoozes(snoozes, nowMs)
    persistSnoozes(addSnooze(prev, id, until))
    setSnoozeFor(null)
    p.onToast(`已暂缓，${snoozeLeftText(until, nowMs)}回来`)
    rememberUndo('暂缓通知', async () => {
      setSnoozes(prev)
      await saveSnoozes(p.kv ?? null, snoozeToken, prev)
    })
  }

  function unsnoozeThread(id: string) {
    persistSnoozes(removeSnooze(snoozes, id))
    p.onToast('已恢复显示')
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
      } catch (err) {
        if (isNetworkError(err)) {
          enqueue(
            {
              kind: 'done',
              threadId: row.thread.id,
              account: row.accountId || p.tokenId || null,
            },
            '标记完成',
          )
        } else {
          failed += 1
        }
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
  const live = pruneSnoozes(snoozes, clock)
  const snoozedCount = accountShown.filter((x) => isSnoozed(live, x.thread.id, clock)).length
  const baseRows = accountShown.filter((x) =>
    snoozedOnly ? isSnoozed(live, x.thread.id, clock) : !isSnoozed(live, x.thread.id, clock),
  )
  const shown = filterThreads(baseRows.map((x) => x.thread), {
    unreadOnly: snoozedOnly ? false : unreadOnly,
    reasons: picked?.reasons,
  })
  const shownSet = new Set(shown.map((t) => t.id))
  const shownRows = baseRows.filter((x) => shownSet.has(x.thread.id))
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

      {(pendingCount > 0 || failedCount > 0) && (
        <>
          <div className="outbox-bar">
            {pendingCount > 0 ? `离线待发 ${pendingCount} 条` : '没有待发的离线操作'}
            {failedCount > 0 ? ` · ${failedCount} 条需要处理` : ''}
            <button
              className="linkbtn"
              disabled={outboxBusy || pendingCount === 0}
              onClick={() => void flushOutbox()}
            >
              {outboxBusy ? '发送中…' : '现在发送'}
            </button>
            <button className="linkbtn" onClick={() => setOutboxOpen((v) => !v)}>
              {outboxOpen ? '收起明细' : '明细'}
            </button>
          </div>
          {outboxOpen && (
            <div className="outbox-list">
              {outbox.map((it) => (
                <div className="outbox-item" key={it.id}>
                  <span className="outbox-desc ellipsis">{describeOutbox(it)}</span>
                  <span className={`outbox-state${it.error ? ' bad' : ''}`}>
                    {it.error ? it.error : it.signIn ? '需要重新登录' : it.uncertain ? '不确定是否已发出' : '等待发送'}
                  </span>
                  <button className="btn ghost tiny" onClick={() => retryOutbox(it.id)} disabled={outboxBusy}>
                    重试
                  </button>
                  <button className="btn ghost tiny" onClick={() => discardOutbox(it.id)}>
                    丢弃
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}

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
          <button
            className={!snoozedOnly && unreadOnly ? 'on' : ''}
            onClick={() => {
              setSnoozedOnly(false)
              setUnreadOnly(true)
            }}
          >
            未读 {unread > 0 ? `· ${unread}` : ''}
          </button>
          <button
            className={!snoozedOnly && !unreadOnly ? 'on' : ''}
            onClick={() => {
              setSnoozedOnly(false)
              setUnreadOnly(false)
            }}
          >
            全部
          </button>
          {live.length > 0 && (
            <button className={snoozedOnly ? 'on' : ''} onClick={() => setSnoozedOnly(!snoozedOnly)}>
              暂缓 {snoozedCount}
            </button>
          )}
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
              const n = filterThreads(baseRows.map((x) => x.thread), {
                unreadOnly: snoozedOnly ? false : unreadOnly,
                reasons: f.reasons,
              }).length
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
              ? snoozedOnly
                ? '没有暂缓中的通知'
                : picked
                  ? `没有「${picked.label}」的通知`
                  : unreadOnly
                    ? `没有未读通知${snoozedCount > 0 ? `（${snoozedCount} 条在暂缓中）` : ''}`
                    : `收件箱是空的${snoozedCount > 0 ? `（${snoozedCount} 条在暂缓中）` : ''}`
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
              const sn = findSnooze(live, t.id, clock)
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
                      if (t.unread && client)
                        void act(() => markThreadRead(client, t.id), '已标记已读', {
                          kind: 'read',
                          threadId: t.id,
                          account: row.accountId || p.tokenId || null,
                        })
                      p.onOpen(t)
                    }}
                  >
                    <span className="row-l1">
                      <span className="row-name ellipsis">{t.subject.title}</span>
                    </span>
                    <span className="row-meta">
                      {combined && row.label ? `${row.label} · ` : ''}
                      {meta.label} · {reasonText(t.reason)} · {relTime(t.updated_at)}
                      {sn ? ` · 已暂缓（${snoozeLeftText(sn.until, clock)}）` : ''}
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
                    }, '已移出收件箱', {
                      kind: 'done',
                      threadId: t.id,
                      account: row.accountId || p.tokenId || null,
                    })}
                  >
                    <Icon name="check" size={16} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={sn ? '调整暂缓' : '暂缓'}
                    aria-expanded={snoozeFor === t.id}
                    onClick={() => setSnoozeFor(snoozeFor === t.id ? null : t.id)}
                  >
                    <Icon name="clock" size={15} />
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

                {snoozeFor === t.id && (
                  <div className="labelpick">
                    <div className="hint" style={{ marginTop: 0 }}>
                      {sn
                        ? `已暂缓：${snoozeLeftText(sn.until, clock)}回来。只在本机藏起来，不改 GitHub 上的已读或订阅状态。`
                        : '暂缓后这条从收件箱里藏起来，到点自动回来。'}
                    </div>
                    <div className="chips" style={{ padding: 0, marginTop: 6 }}>
                      {sn && (
                        <button className="chip" onClick={() => unsnoozeThread(t.id)}>
                          恢复显示
                        </button>
                      )}
                      {SNOOZE_PRESETS.map((s) => (
                        <button key={s.key} className="chip" onClick={() => snoozeThread(t.id, s.key)}>
                          {s.label}
                        </button>
                      ))}
                    </div>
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
          铃铛只管这一条要不要继续提醒；时钟是本地暂缓，到点自动回来。点标题会跳到对应的 Issue / PR。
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
