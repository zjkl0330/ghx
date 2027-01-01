import { useEffect, useState } from 'react'
import { isPinned } from '../lib/pins'
import type { PkgKind } from '../lib/rel-badge'
import { snapshotAge } from '../lib/snapshot'
import type { RepoSort } from '../lib/sort'
import type { RepoFilterVisibility } from '../lib/repos'
import type { Repo } from '../lib/types'
import type { ForkReminderItem } from '../lib/fork-reminder'
import { Icon } from './icons'
import { langColor } from '../lib/lang-color'
import { useWatchSearch } from './useWatchSearch'
import { WatchSearchBtn } from './WatchSearchBtn'

/** 顶栏空间紧，排序按钮只放两三个字的简称 */
const SORT_SHORT: Record<RepoSort, string> = {
  pushed: '推送',
  updated: '更新',
  created: '创建',
  stars: 'Star',
  name: '名称',
}


function relTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const diff = Date.now() - t
  const m = Math.floor(diff / 60000)
  if (m < 60) return `${Math.max(m, 1)} 分钟前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d} 天前`
  const mo = Math.floor(d / 30)
  if (mo < 12) return `${mo} 个月前`
  return `${Math.floor(mo / 12)} 年前`
}

interface Props {
  repos: Repo[]
  loading: boolean
  error: string | null
  query: string
  onQuery: (v: string) => void
  visibility: RepoFilterVisibility
  onVisibility: (v: RepoFilterVisibility) => void
  /** live 不含归档：「全部」这个数字必须等于点进去能看到的行数 */
  counts: { total: number; public: number; private: number; archived: number; live: number }
  selectMode: boolean
  selected: Set<string>
  onToggleSelect: (repo: Repo) => void
  onEnterSelect: () => void
  onExitSelect: () => void
  onRefresh: () => void
  hasToken: boolean
  /** 无令牌模式：列表是本地收藏，空状态与刷新语义都不一样 */
  guest?: boolean
  /** 已格式化的账号显示名：校验过是 @login，未校验时退回令牌名 */
  account: string | null
  /** 真实头像；加载失败或为空时回退到首字母 */
  avatarUrl?: string | null
  /** 打开个人页（点头像进） */
  onOpenProfile: () => void
  /** 打开账号切换面板（点账号名进）。只有一个账号时可以不给，退化成进个人页 */
  onOpenAccounts?: () => void
  /** 账号总数，大于 1 时账号名后面带一个可点的切换标记 */
  accountCount?: number
  /** 未读通知数，大于 0 时铃铛上带红点 */
  unread?: number
  onOpenNotifications?: () => void
  /** 已翻好的仓库简介，按 full_name 索引 */
  descZh?: Record<string, string>
  onOpenRepo: (repo: Repo) => void
  updateVersion: string | null
  /** 这条更新是不是预发布，用来在横幅上标「测试版」 */
  updateBeta?: boolean
  onOpenUpdate: () => void
  /**
   * 当前账号令牌的剩余天数，14 天内（含已过期为负数）才有值。
   * 过期后所有接口都会 401，与其等用户点到红字，不如在首页先提醒。
   */
  tokenDays?: number | null
  onOpenTokens?: () => void
  onCreate: () => void
  canCreate: boolean
  sort: RepoSort
  onOpenSort: () => void
  /** 有值表示当前列表来自本地快照，网络刷新还在后面跑 */
  snapshotAt: number | null
  /** 本地置顶的仓库（full_name），排在最前面 */
  pins: string[]
  onTogglePin: (repo: Repo) => void
  /**
   * 发行版里有没有安装包，按 full_name 索引。
   *
   * 这份数据是异步补上来的：先渲染列表，探测结果回来一条更新一条，
   * 所以这里允许缺项，缺了就是「还没查到」或「没有」。
   */
  pkgBadges?: Record<string, PkgKind[]>
  /** 后台下载：有下载在跑（或有断点）时，顶部挂一条，点一下回到下载页 */
  dl?: { running: boolean; name: string; sub: string } | null
  onOpenDownload?: () => void
  /** 本次会话里 star 过的仓库（full_name），用来把星标点亮 */
  starred?: Set<string>
  /** 点行内的星标：直接 star / 取消 star，不打开仓库 */
  onStar?: (repo: Repo) => void
  /** 自己的复刻中，主分支落后上游的提醒（full_name → 文案） */
  forkBehind?: Record<string, string>
  /** 主分支落后上游的复刻列表，供首页提醒条展开后逐条同步 */
  forkReminders?: ForkReminderItem[]
  /** 因数量上限没有检查的复刻数 */
  forkCheckSkipped?: number
  /** 同步某个复刻的默认分支；由 App 负责取客户端、审计与刷新 */
  onSyncFork?: (repo: Repo) => Promise<string>
  /** 已无视上游更新提醒的复刻（面板底部可管理、可恢复） */
  forkIgnoredList?: Repo[]
  /** 无视某个复刻的上游更新提醒 */
  onIgnoreFork?: (repo: Repo) => void
  /** 恢复某个复刻的上游更新提醒 */
  onRestoreFork?: (repo: Repo) => void
  /** 关注仓库的新版本提醒 */
  releaseAlerts?: Array<{ repo: string; tag: string; url?: string }>
  onDismissReleaseAlert?: (full: string) => void
  onToast?: (msg: string) => void
}

/** 首页仓库列表默认只铺一页，剩下的折起来 —— 仓库多的人第一屏永远是满的 */
const PAGE_SIZE = 30

export function RepoList(p: Props) {
  const [avatarFailed, setAvatarFailed] = useState(false)
  /** 主分支更新提醒面板与逐条同步的现场 */
  const [forkPanelOpen, setForkPanelOpen] = useState(false)
  const [forkBusy, setForkBusy] = useState<string | null>(null)
  const [forkAllBusy, setForkAllBusy] = useState(false)
  const [forkResults, setForkResults] = useState<Record<string, { ok: boolean; text: string }>>({})
  /** 第二页往后展开没有。筛选、搜索、进批量选择都会重新算，见下面的 shown */
  const [expanded, setExpanded] = useState(false)

  /**
   * 同步完成后提醒条目会暂时消失；但上游仓库可能很快又推送新提交，
   * 刷新后同一仓库会再次进入提醒。这时不能继续显示上一次的「已同步」文案，
   * 也不能让面板保持上次的展开状态。
   *
   * - 不再需要同步的条目：清掉它的结果；
   * - 仍然需要同步的条目：若之前是成功结果，也清掉，改显示当前的落后状态；
   * - 提醒列表清空：把展开的面板收起，下次出现时先显示折叠条。
   */
  useEffect(() => {
    setForkResults((prev) => {
      const names = new Set((p.forkReminders ?? []).map((item) => item.repo.full_name))
      const next: Record<string, { ok: boolean; text: string }> = {}
      let changed = false
      for (const [name, res] of Object.entries(prev)) {
        if (!names.has(name)) {
          changed = true
          continue
        }
        if (res.ok) {
          changed = true
          continue
        }
        next[name] = res
      }
      return changed ? next : prev
    })
    if ((p.forkReminders ?? []).length === 0) setForkPanelOpen(false)
  }, [p.forkReminders])

  async function syncOneFork(repo: Repo) {
    if (!p.onSyncFork || forkBusy || forkAllBusy) return
    setForkBusy(repo.full_name)
    try {
      const msg = await p.onSyncFork(repo)
      setForkResults((prev) => ({ ...prev, [repo.full_name]: { ok: true, text: msg } }))
      p.onToast?.(`${repo.name}：${msg}`)
      if ((p.forkReminders ?? []).length <= 1) setForkPanelOpen(false)
    } catch (err) {
      const msg = (err as Error).message
      setForkResults((prev) => ({ ...prev, [repo.full_name]: { ok: false, text: msg } }))
    } finally {
      setForkBusy(null)
    }
  }

  async function syncAllForks() {
    if (!p.onSyncFork || forkAllBusy) return
    const items = [...(p.forkReminders ?? [])]
    if (items.length === 0) return
    setForkAllBusy(true)
    let ok = 0
    let failed = 0
    for (const item of items) {
      setForkBusy(item.repo.full_name)
      try {
        const msg = await p.onSyncFork(item.repo)
        ok += 1
        setForkResults((prev) => ({ ...prev, [item.repo.full_name]: { ok: true, text: msg } }))
      } catch (err) {
        failed += 1
        setForkResults((prev) => ({
          ...prev,
          [item.repo.full_name]: { ok: false, text: (err as Error).message },
        }))
      }
    }
    setForkBusy(null)
    setForkAllBusy(false)
    if (failed === 0) setForkPanelOpen(false)
    p.onToast?.(failed > 0 ? `已同步 ${ok} 个复刻，失败 ${failed} 个` : `已同步 ${ok} 个复刻主分支`)
  }
  /*
   * 手表上搜索默认折叠成顶栏里的一个放大镜。
   *
   * 227px 圆屏里，搜索框单独占 23px、筛选行 22px，两行就是 45px —— 而这两件
   * 事都是低频操作。折叠后手表首屏只剩一行筛选，列表可视区从 69px 涨到 92px。
   * 手机不受影响：那边的搜索是常显的（`.searchbtn` 在手机上不渲染显示）。
   *
   * 折叠状态与星标页、热门页共用同一个 hook，见 useWatchSearch。
   */
  const ws = useWatchSearch(p.query)
  const initial = (p.account ?? '?').slice(0, 1).toUpperCase()
  const showAvatar = p.avatarUrl && !avatarFailed
  /**
   * 一页之外的先收起来。
   * 批量选择时临时全展开：只选得到第一页的话，这个功能就是残的。
   */
  const needsFold = p.repos.length > PAGE_SIZE
  const shown = p.selectMode || expanded ? p.repos : p.repos.slice(0, PAGE_SIZE)

  return (
    <>
      <div className="topbar">
        <button className="avatar-btn" onClick={p.onOpenProfile} aria-label="打开个人页">
          {showAvatar ? (
            <img
              className="avatar avatar-img"
              src={p.avatarUrl as string}
              alt={p.account ?? '头像'}
              onError={() => setAvatarFailed(true)}
            />
          ) : (
            <div className="avatar">{initial}</div>
          )}
        </button>
        <button
          className="who who-btn"
          onClick={p.onOpenAccounts ?? p.onOpenProfile}
          aria-label={(p.accountCount ?? 0) > 1 ? '切换账号' : '打开个人页'}
        >
          <span className="who-name">{p.account ?? '未连接账号'}</span>
          {/* 多账号时把「N 个仓库」让位给账号名与切换箭头，仓库数下面那行也有 */}
          {(p.accountCount ?? 0) <= 1 && (
            <span className="who-meta"> · {p.counts.total} 个仓库</span>
          )}
          {(p.accountCount ?? 0) > 1 && <Icon name="chevron" size={11} className="who-swap" />}
        </button>
        <div className="spacer" />
        {/*
          手表专用的搜索入口。放在顶栏而不是筛选行：筛选行在 227px 里刚好
          放得下三档 + 排序，再多一个按钮就会把「公开 / 私有」挤出去。
          顶栏本来就是横向可滚的，多一个图标不影响。
        */}
        <WatchSearchBtn onClick={ws.show} />
        {p.onOpenNotifications && (
          <button className="icon-btn bell-btn" onClick={p.onOpenNotifications} aria-label="通知">
            <Icon name="bell" size={17} />
            {(p.unread ?? 0) > 0 && <span className="bell-dot" />}
          </button>
        )}
        <button className="icon-btn" onClick={p.onRefresh} aria-label="刷新">
          <Icon name="refresh" size={17} />
        </button>
        {!p.guest && (
          <button className="icon-btn" onClick={p.onCreate} aria-label="新建仓库" disabled={!p.canCreate}>
            <Icon name="plus" size={17} />
          </button>
        )}
        {!p.guest && (
          <button
            className="icon-btn"
            onClick={p.selectMode ? p.onExitSelect : p.onEnterSelect}
            aria-label="批量选择"
            style={p.selectMode ? { color: 'var(--blue)' } : undefined}
          >
            <Icon name="select" size={17} />
          </button>
        )}
      </div>

      <div className="page" style={{ marginTop: 0 }}>
        <div className={`listhead${ws.open ? ' searching' : ''}`}>
          <div className="search">
            <Icon name="search" size={14} />
            <input
              ref={ws.inputRef}
              value={p.query}
              onChange={(e) => p.onQuery(e.target.value)}
              onBlur={ws.foldIfEmpty}
              placeholder="搜索仓库名、描述或话题"
              autoCapitalize="off"
              spellCheck={false}
            />
            {p.query && (
              <button onClick={() => p.onQuery('')} aria-label="清空" style={{ color: 'inherit' }}>
                <Icon name="close" size={13} />
              </button>
            )}
          </div>

          <div className="segrow">
            <div className="seg" style={{ margin: 0, flex: 1 }}>
              {(
                [
                  ['all', '全部', p.counts.live],
                  ['public', '公开', p.counts.public],
                  ['private', '私有', p.counts.private],
                  // 一个归档都没有时不占位置：绝大多数账号永远看不到这一档
                  ...(p.counts.archived > 0
                    ? ([['archived', '归档', p.counts.archived]] as const)
                    : []),
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  className={p.visibility === key ? 'on' : ''}
                  onClick={() => p.onVisibility(key)}
                >
                  {label}
                  {/* 数字小一号、颜色淡一档：读起来是「标签 + 计数」，不是「全部44」一个词 */}
                  <em className="seg-n">{count}</em>
                </button>
              ))}
            </div>
            <button className="sortbtn" onClick={p.onOpenSort} aria-label="排列方式">
              <Icon name="sort" size={13} />
              {SORT_SHORT[p.sort]}
            </button>
          </div>
        </div>

        {p.tokenDays != null && p.onOpenTokens && (
          <button className={`tokenbar${p.tokenDays < 0 ? ' bad' : ''}`} onClick={p.onOpenTokens}>
            <Icon name="clock" size={14} />
            <span className="ellipsis">
              {p.tokenDays < 0 ? '令牌已过期，接口会全部失败' : `令牌还有 ${p.tokenDays} 天过期`}
            </span>
            <em>去续期</em>
          </button>
        )}

        {p.updateVersion && (
          <div className="updatebar">
            <Icon name="download" size={14} />
            <span>
              新版本 v{p.updateVersion}
              {p.updateBeta ? '（测试版）' : ''} 可用
            </span>
            <button onClick={p.onOpenUpdate}>查看</button>
          </div>
        )}

        {p.dl && (
          <button className={`dlbar${p.dl.running ? ' on' : ''}`} onClick={p.onOpenDownload}>
            <span className="dlbar-ic">
              <Icon name="download" size={14} />
            </span>
            <span className="dlbar-main">
              <b className="ellipsis">{p.dl.name}</b>
              <i>{p.dl.sub}</i>
            </span>
            <span className="dlbar-act">{p.dl.running ? '查看' : '继续'}</span>
          </button>
        )}

        {!p.guest &&
          p.onSyncFork &&
          ((p.forkReminders?.length ?? 0) > 0 || (p.forkIgnoredList?.length ?? 0) > 0) && (
          <>
            <button
              className="forkbar"
              onClick={() => setForkPanelOpen((v) => !v)}
              aria-label="查看主分支有更新的复刻"
            >
              <Icon name="fork" size={14} />
              <span className="ellipsis">
                {(p.forkReminders?.length ?? 0) > 0
                  ? `有 ${p.forkReminders!.length} 个复刻的主分支落后上游`
                  : `已无视 ${p.forkIgnoredList!.length} 个仓库的上游更新`}
              </span>
              <em>{forkPanelOpen ? '收起' : '查看'}</em>
            </button>
            {forkPanelOpen && (
              <div className="panel fork-panel">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b style={{ fontSize: 13 }}>主分支有更新的复刻</b>
                  <span className="spacer" />
                  {(p.forkReminders?.length ?? 0) > 0 && (
                    <button
                      className="btn ghost tiny"
                      disabled={forkAllBusy || !!forkBusy}
                      onClick={() => void syncAllForks()}
                    >
                      {forkAllBusy ? '正在同步…' : `全部同步（${p.forkReminders!.length}）`}
                    </button>
                  )}
                </div>
                <div className="hint" style={{ marginTop: 4, lineHeight: 1.6 }}>
                  只会更新自己 fork 的默认分支，不会修改上游仓库。分叉的 fork 由 GitHub 尝试合并，有冲突会说明原因。
                  不想再被提醒的仓库点「无视」；已无视的列在下面，随时可恢复。
                </div>
                {(p.forkCheckSkipped ?? 0) > 0 && (
                  <div className="hint" style={{ marginTop: 4 }}>
                    为节省配额，本轮只检查了最近推送的复刻，另有 {p.forkCheckSkipped} 个未检查。
                  </div>
                )}
                <div
                  className="multi-list"
                  style={{ marginTop: 8, maxHeight: 260, overflowY: 'auto' }}
                >
                  {(p.forkReminders ?? []).map((item) => {
                    const res = forkResults[item.repo.full_name]
                    const busy = forkBusy === item.repo.full_name
                    return (
                      <div
                        key={item.repo.full_name}
                        className="multi-row"
                        style={{ cursor: 'default' }}
                      >
                        <span className="multi-main">
                          <b className="ellipsis">{item.repo.full_name}</b>
                          <i className="ellipsis">
                            {res && !res.ok ? res.text : item.text}
                            {item.upstream ? ` · 上游 ${item.upstream}` : ''}
                          </i>
                        </span>
                        <button
                          className="btn ghost tiny"
                          disabled={busy || forkAllBusy || !p.onSyncFork}
                          onClick={() => void syncOneFork(item.repo)}
                        >
                          {busy ? '同步中…' : '同步主分支'}
                        </button>
                        {p.onIgnoreFork && (
                          <button
                            className="btn ghost tiny"
                            disabled={busy || forkAllBusy}
                            onClick={() => p.onIgnoreFork?.(item.repo)}
                          >
                            无视
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                {(p.forkIgnoredList?.length ?? 0) > 0 && (
                  <div style={{ marginTop: 8 }}>
                    <div className="hint">
                      已无视 {p.forkIgnoredList!.length} 个仓库的上游更新，不会再提醒。
                    </div>
                    <div className="multi-list" style={{ marginTop: 6, maxHeight: 150, overflowY: 'auto' }}>
                      {p.forkIgnoredList!.map((r) => (
                        <div key={r.full_name} className="multi-row" style={{ cursor: 'default' }}>
                          <span className="multi-main">
                            <b className="ellipsis">{r.full_name}</b>
                            <i>不再提醒上游更新</i>
                          </span>
                          {p.onRestoreFork && (
                            <button className="btn ghost tiny" onClick={() => p.onRestoreFork?.(r)}>
                              恢复提醒
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {p.snapshotAt !== null && p.loading && (
          <div className="snapbar">
            显示 {snapshotAge(p.snapshotAt)} 的本地数据，正在刷新…
          </div>
        )}

        {p.error && (
          <div className="warnbox" style={{ margin: '12px 16px 0' }}>
            <Icon name="warn" size={14} />
            <span>
              {p.repos.length > 0
                ? `刷新失败：${p.error.replace(/[。.]$/, '')}。下面是上次拿到的列表`
                : p.error}
            </span>
            <button className="warn-retry" onClick={p.onRefresh}>
              重试
            </button>
          </div>
        )}

        {p.loading && p.repos.length === 0 && (
          <div className="empty">正在拉取仓库…</div>
        )}

        {!p.loading && p.repos.length === 0 && !p.error && (
          <div className="empty">
            <b>{p.visibility === 'archived' ? '没有归档的仓库' : '没有匹配的仓库'}</b>
            {p.guest
              ? '无令牌模式：去热门或搜索里找仓库，点星标就会加入本地收藏。'
              : !p.hasToken
                ? '点左上角头像进「令牌保险库」，导入一个 PAT。'
                : p.visibility === 'archived'
                  ? '归档过的仓库会出现在这里，点进去可以随时取消归档。'
                  : '换个筛选条件，或点右上角刷新。'}
          </div>
        )}

        {p.repos.length > 0 && (
          <div className="rows">
            {shown.map((r) => {
              const on = p.selected.has(r.full_name)
              return (
                <button
                  key={r.id}
                  className={`row${on ? ' selected' : ''}${isPinned(p.pins, r.full_name) ? ' pinned' : ''}`}
                  onClick={() => {
                    if (p.selectMode) p.onToggleSelect(r)
                    else p.onOpenRepo(r)
                  }}
                >
                  {p.selectMode ? (
                    <span className={`checkbox${on ? ' on' : ''}`}>
                      <Icon name="check" size={12} />
                    </span>
                  ) : (
                    <span className="row-ic">
                      <Icon name="repo" size={15} />
                    </span>
                  )}
                  <span className="row-main">
                    <span className="row-l1">
                      <span className="row-name">{r.name}</span>
                      <span className="badge">{r.private ? 'Private' : 'Public'}</span>
                      {(p.pkgBadges?.[r.full_name] ?? []).map((k) => (
                        <span
                          key={k}
                          className={`badge pkg ${k}`}
                          title={
                            k === 'apk'
                              ? '发行版里有 APK 安装包'
                              : '发行版里有 EXE 安装包'
                          }
                        >
                          {k === 'apk' ? 'APK' : 'EXE'}
                        </span>
                      ))}
                      {r.archived && <span className="badge archived">Archived</span>}
                      {!p.guest && p.forkBehind?.[r.full_name] && (
                        <span
                          className="badge behind"
                          title={p.forkBehind[r.full_name]}
                        >
                          主分支有更新
                        </span>
                      )}
                    </span>
                    {(() => {
                      const zh = p.descZh?.[r.full_name]
                      const text = zh ?? r.description
                      if (!text) return null
                      return (
                        <span className={`row-desc${zh ? ' with-mark' : ''}`}>
                          <span className="desc-text">{text}</span>
                          {zh && <span className="tr-mark">译</span>}
                        </span>
                      )
                    })()}
                    <span className="row-meta">
                      {r.language && (
                        <span>
                          <span className="dot" style={{ background: langColor(r.language) }} />
                          {r.language}
                        </span>
                      )}
                      {(() => {
                        const on = p.starred?.has(r.full_name) ?? false
                        return (
                          <span
                            className={`row-star${on ? ' on' : ''}`}
                            role="button"
                            tabIndex={-1}
                            aria-label={on ? '取消 star' : 'star 这个仓库'}
                            title={on ? '点一下取消 star' : '点一下 star'}
                            onClick={(e) => {
                              // 行本身是 button，不拦住冒泡就会顺手打开仓库
                              e.stopPropagation()
                              p.onStar?.(r)
                            }}
                          >
                            {on ? '★' : '☆'} {r.stargazers_count + (on ? 1 : 0)}
                          </span>
                        )
                      })()}
                      <span>⑂ {r.forks_count}</span>
                      <span>{relTime(r.pushed_at)}</span>
                    </span>
                  </span>
                  <span
                    className={`pin-btn${isPinned(p.pins, r.full_name) ? ' on' : ''}`}
                    role="button"
                    tabIndex={-1}
                    aria-label={isPinned(p.pins, r.full_name) ? '取消置顶' : '置顶'}
                    onClick={(e) => {
                      // 行本身是 button，不拦住冒泡就会顺手打开仓库
                      e.stopPropagation()
                      p.onTogglePin(r)
                    }}
                  >
                    <Icon name="pin" size={13} />
                  </span>
                </button>
              )
            })}
          </div>
        )}

        {needsFold && !p.selectMode && (
          <button className="foldbar" onClick={() => setExpanded((v) => !v)}>
            {expanded
              ? `收起，只看第一页（${PAGE_SIZE} 个）`
              : `展开全部 ${p.repos.length} 个仓库`}
          </button>
        )}
      </div>
    </>
  )
}
