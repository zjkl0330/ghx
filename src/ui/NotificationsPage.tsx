import { Fragment, useCallback, useEffect, useState } from 'react'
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
  unreadCount,
  type NotificationThread,
  type ThreadSubscription,
} from '../lib/notifications'
import { relTime } from '../lib/format'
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
}) {
  const [items, setItems] = useState<NotificationThread[]>([])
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

  const supported = canUseNotifications(p.scopes, p.tokenKind)

  const load = useCallback(
    async (silent = false) => {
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
          setItems(r.items)
          p.onUnread(unreadCount(r.items))
        }
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setLoading(false)
      }
    },
    // onUnread 可能每次渲染都变，故意不入依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [p.client, supported],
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
  async function openSub(t: NotificationThread) {
    if (subFor === t.id) {
      setSubFor(null)
      return
    }
    setSubFor(t.id)
    if (subState[t.id] || !p.client) return
    try {
      const s = await getThreadSubscription(p.client, t.id)
      setSubState((cur) => ({ ...cur, [t.id]: s }))
    } catch (err) {
      p.onToast((err as Error).message)
      setSubFor(null)
    }
  }

  async function toggleSub(t: NotificationThread) {
    const cur = subState[t.id]
    if (!cur || !p.client) return
    const next = !cur.subscribed
    await act(async () => {
      await setThreadSubscription(p.client!, t.id, next)
      // 订阅成功后 ignored 必然被清掉，否则界面会同时说「已订阅」和「已静音」
      setSubState((s) => ({ ...s, [t.id]: { ...cur, subscribed: next, ignored: false } }))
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

  const picked = REASON_FILTERS.find((f) => f.key === reason) ?? null
  const shown = filterThreads(items, { unreadOnly, reasons: picked?.reasons })
  const groups = groupByRepo(shown)
  const unread = unreadCount(items)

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

      <div className="page" style={{ marginTop: 0 }}>
        <div className="seg" style={{ margin: '8px 16px 0' }}>
          <button className={unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(true)}>
            未读 {unread > 0 ? `· ${unread}` : ''}
          </button>
          <button className={!unreadOnly ? 'on' : ''} onClick={() => setUnreadOnly(false)}>
            全部
          </button>
        </div>

        {/* 有通知才显示原因筛选：空收件箱上再摆一排 0 是噪声 */}
        {items.length > 0 && (
          <div className="chips reason-chips">
            <button className={`chip${reason === null ? ' on' : ''}`} onClick={() => setReason(null)}>
              全部原因
            </button>
            {REASON_FILTERS.map((f) => {
              const n = filterThreads(items, { unreadOnly, reasons: f.reasons }).length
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
              const meta = subjectMeta(t.subject.type)
              const sub = subState[t.id]
              return (
                <Fragment key={t.id}>
                <div className={`row notif-row${t.unread ? ' unread' : ''}`}>
                  <span className="file-ic">
                    <Icon name={meta.icon} size={16} />
                  </span>
                  <div
                    className="row-main"
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (t.unread) void act(() => markThreadRead(p.client!, t.id), '已标记已读')
                      p.onOpen(t)
                    }}
                  >
                    <span className="row-l1">
                      <span className="row-name ellipsis">{t.subject.title}</span>
                    </span>
                    <span className="row-meta">
                      {meta.label} · {reasonText(t.reason)} · {relTime(t.updated_at)}
                    </span>
                  </div>
                  <button
                    className="icon-btn"
                    aria-label={subFor === t.id ? '收起订阅设置' : '订阅设置'}
                    aria-expanded={subFor === t.id}
                    disabled={busy}
                    onClick={() => void openSub(t)}
                  >
                    <Icon name="bell" size={15} />
                  </button>
                  <button
                    className="icon-btn"
                    aria-label="标记完成"
                    disabled={busy}
                    onClick={() => void act(() => markThreadDone(p.client!, t.id), '已移出收件箱')}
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
                            onClick={() => void toggleSub(t)}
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
          标记完成（✓）会让这条通知不再出现在收件箱里，等同于网页上的 Done；
          铃铛只管这一条要不要继续提醒。点标题会跳到对应的 Issue / PR。
        </div>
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
