import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GitHubClient } from '../lib/api'
import { descText, pickDescItems } from '../lib/desc'
import { useKeptState } from './useKept'
import { groupByLanguage, topLanguages } from '../lib/stars'
import {
  assignFolder,
  folderCounts,
  filterByFolder,
  applySuggestions,
  suggestAssignments,
  readStarFolders,
  writeStarFolders,
  type FolderSelection,
  type StarFolderStore,
} from '../lib/star-folders'
import type { Repo } from '../lib/types'
import { Icon } from './icons'
import { StarFolderSheet } from './StarFolderSheet'
import { useDescTranslation, type DescOptions } from './useDescTranslation'
import { useWatchSearch } from './useWatchSearch'
import { WatchSearchBtn } from './WatchSearchBtn'
import { loadStarsSnapshot, peekStarsSnapshot, saveStarsSnapshot } from '../lib/starsCache'
import type { KV } from '../lib/storage'
import { planStarSync, starSyncSummary, starSyncPending, type StarSyncPlan } from '../lib/star-sync'
import type { MultiAccount } from '../lib/multi'

interface Props {
  client: GitHubClient | null
  login: string | null
  /** 文件夹按账号分片；没有账号时用 anon，换账号不会串组 */
  accountId?: string | null
  /** 冷启动快照的存储。没有它就只能等网络，功能不受影响 */
  kv?: KV | null
  /** 把「页内弹层开着」这件事告诉 App 的返回键，否则返回会带着面板跳页签 */
  registerBack?: (fn: () => boolean) => () => void
  descOpts: DescOptions
  onOpenRepo: (repo: Repo) => void
  onToast: (msg: string) => void
  onUnstarred: (fullName: string) => void
  /** 可用于跨账号同步的令牌账号（不含无令牌模式） */
  accounts?: MultiAccount[]
  /** 读取指定令牌账号的全量星标；truncated=true 表示没取全 */
  loadAccountStarred?: (accountId: string) => Promise<{ items: Repo[]; truncated: boolean }>
  /** 用指定账号的令牌写一条 star，由 App 层统一取客户端 */
  writeStarred?: (accountId: string, repo: Repo, starred: boolean) => Promise<void>
  /** 一轮同步结束：App 负责审计、失效快照；页面只做展示 */
  onStarSyncFinished?: (targetId: string, summary: string, plan?: StarSyncPlan) => void | Promise<void>
}

type View = 'list' | 'group'

function relTime(iso: string): string {
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return '—'
  const d = Math.floor((Date.now() - t) / 86400000)
  if (d < 1) return '今天'
  if (d < 30) return `${d} 天前`
  if (d < 365) return `${Math.floor(d / 30)} 个月前`
  return `${Math.floor(d / 365)} 年前`
}

export function StarsPage(p: Props) {
  /**
   * 浏览现场的命名空间，按账号分开。
   *
   * 这页和热门一样，点进仓库就会被路由顶掉、整块卸载。搜索词、看法（列表/语言）、
   * 语言筛选与文件夹选择要是全丢，退回来就像「回到刚打开星标的样子」。
   * 只留这几个「我在看什么」的字段；星标列表本身不缓存，回来照常按页拉。
   */
  const viewKey = `starsview:${p.accountId ?? 'none'}`
  /**
   * App 解锁时预热过的快照。同步取 —— 取到就第一帧有列表，
   * 不会先空一屏「正在加载」再把内容贴上来。
   */
  const seed = peekStarsSnapshot(p.accountId)
  const [repos, setRepos] = useState<Repo[]>(() => seed?.data ?? [])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useKeptState(`${viewKey}:q`, '')
  /** 手表上搜索折叠进顶栏放大镜；手机上 CSS 不生效，输入框照常摆着 */
  const ws = useWatchSearch(query)
  const [busy, setBusy] = useState<string | null>(null)
  const [view, setView] = useKeptState<View>(`${viewKey}:view`, 'list')
  const [lang, setLang] = useKeptState<string | null>(`${viewKey}:lang`, null)
  /** 首屏之后还能不能继续翻。之前写死 3 页，star 多的人第 151 个以后直接看不见 */
  const [nextPage, setNextPage] = useState(seed ? 2 : 4)
  const [allLoaded, setAllLoaded] = useState(seed ? seed.data.length < 50 : false)
  const [moreLoading, setMoreLoading] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  /**
   * 请求序号。换账号时上一个账号的慢响应可能后到，不拦住就会把
   * B 的页面刷成 A 的星标 —— 这是多账号下最典型的串号。
   */
  const seq = useRef(0)
  /** 这一屏是不是已经有内容了（快照或网络）。有的话刷新时不再显示骨架 */
  const hasData = useRef(!!seed)

  /**
   * 换账号先清场。
   *
   * 之前只依赖 client 变化触发重新拉取，但列表要等新数据回来才替换：
   * 顶部已经写着 @B，下面还是 @A 的星标仓库，还带着 A 的搜索词。
   * 这里在拉取之前就把它们清掉，宁可空一屏也不要给错数据。
   */
  const lastClient = useRef(p.client)
  useEffect(() => {
    if (lastClient.current === p.client) return
    lastClient.current = p.client
    seq.current += 1
    setRepos([])
    setQuery('')
    setLang(null)
    setNextPage(4)
    setAllLoaded(false)
    setError(null)
    setMoreError(null)
    setMoreLoading(false)
    setBusy(null)
    setView('list')
    hasData.current = false
  }, [p.client])

  /** 星标文件夹：纯本地，按账号分片 */
  const [folders, setFolders] = useState<StarFolderStore>(() => readStarFolders(p.accountId))
  const [folderSel, setFolderSel] = useKeptState<FolderSelection>(`${viewKey}:folder`, 'all')
  const [folderSheet, setFolderSheet] = useState<
    { kind: 'assign'; repo: Repo } | { kind: 'manage' } | null
  >(null)

  /** 跨账号 Star 同步面板 */
  const [syncOpen, setSyncOpen] = useState(false)
  const [syncSource, setSyncSource] = useState('')
  const [syncTarget, setSyncTarget] = useState('')
  const [syncData, setSyncData] = useState<{
    source: Repo[]
    target: Repo[]
    truncated: boolean
  } | null>(null)
  const [syncLoading, setSyncLoading] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncRemove, setSyncRemove] = useState(false)
  const [syncRunning, setSyncRunning] = useState(false)
  const [syncProgress, setSyncProgress] = useState({ done: 0, total: 0, current: '' })
  const [syncResults, setSyncResults] = useState<{ name: string; ok: boolean; text: string }[]>([])
  const [syncSummary, setSyncSummary] = useState<string | null>(null)
  /** 同步过程中的账号切换序号：只用于防止把旧结果写到新账号的界面 */
  const syncSeq = useRef(0)
  const syncAccounts = p.accounts ?? []
  const canSync = syncAccounts.length > 1 && !!p.loadAccountStarred && !!p.writeStarred

  useEffect(() => {
    // 换账号时重新读：A 账号分的组不该出现在 B 账号的侧栏里
    setFolders(readStarFolders(p.accountId))
    setFolderSel('all')
    setFolderSheet(null)
    syncSeq.current += 1
    setSyncOpen(false)
    setSyncData(null)
    setSyncError(null)
    setSyncResults([])
    setSyncSummary(null)
    setSyncRunning(false)
    setSyncLoading(false)
  }, [p.accountId])

  useEffect(() => {
    if ((!folderSheet && !syncOpen) || !p.registerBack) return
    // 注册即拿到注销函数：面板关掉时 effect 重跑，旧的处理函数自动摘掉
    return p.registerBack(() => {
      if (syncOpen) {
        if (!syncRunning) setSyncOpen(false)
      } else {
        setFolderSheet(null)
      }
      return true
    })
  }, [folderSheet, syncOpen, syncRunning, p.registerBack])

  const syncPlan = useMemo<StarSyncPlan | null>(
    () => (syncData ? planStarSync(syncData.source, syncData.target, syncRemove && !syncData.truncated) : null),
    [syncData, syncRemove],
  )

  const syncTargetLabel = syncAccounts.find((a) => a.id === syncTarget)?.label ?? ''

  function resetSyncPreview() {
    setSyncData(null)
    setSyncError(null)
    setSyncResults([])
    setSyncSummary(null)
  }

  function openSync() {
    const base = p.accountId ?? ''
    const src = syncAccounts.some((a) => a.id === base) ? base : (syncAccounts[0]?.id ?? '')
    const dst = syncAccounts.find((a) => a.id !== src)?.id ?? ''
    setSyncSource(src)
    setSyncTarget(dst)
    resetSyncPreview()
    setSyncRemove(false)
    setSyncOpen(true)
  }

  async function checkSyncDiff() {
    if (!p.loadAccountStarred || !syncSource || !syncTarget || syncLoading) return
    const mine = syncSeq.current
    setSyncLoading(true)
    resetSyncPreview()
    try {
      const [s, t] = await Promise.all([
        p.loadAccountStarred(syncSource),
        p.loadAccountStarred(syncTarget),
      ])
      if (syncSeq.current !== mine) return
      setSyncData({ source: s.items, target: t.items, truncated: s.truncated || t.truncated })
    } catch (err) {
      if (syncSeq.current !== mine) return
      setSyncError((err as Error).message)
    } finally {
      if (syncSeq.current === mine) setSyncLoading(false)
    }
  }

  async function runSync() {
    if (!syncPlan || !p.writeStarred || syncRunning) return
    if (!starSyncPending(syncPlan)) return
    const ops = [
      ...syncPlan.add.map((repo) => ({ repo, starred: true })),
      ...syncPlan.remove.map((repo) => ({ repo, starred: false })),
    ]
    const mine = syncSeq.current
    setSyncRunning(true)
    setSyncResults([])
    setSyncSummary(null)
    setSyncProgress({ done: 0, total: ops.length, current: '' })
    let failedAdd = 0
    let failedRemove = 0
    const results: { name: string; ok: boolean; text: string }[] = []
    for (let i = 0; i < ops.length; i += 1) {
      const { repo, starred } = ops[i]
      if (syncSeq.current !== mine) break
      setSyncProgress({ done: i, total: ops.length, current: repo.full_name })
      try {
        await p.writeStarred(syncTarget, repo, starred)
        results.push({ name: repo.full_name, ok: true, text: starred ? '已 Star' : '已取消 Star' })
      } catch (err) {
        if (starred) failedAdd += 1
        else failedRemove += 1
        results.push({ name: repo.full_name, ok: false, text: (err as Error).message })
      }
      if (syncSeq.current !== mine) break
      setSyncResults([...results])
      setSyncProgress({ done: i + 1, total: ops.length, current: '' })
    }
    if (syncSeq.current !== mine) return
    const summary = starSyncSummary(syncPlan, failedAdd, failedRemove)
    // 成功的操作落到预览里，按钮随之变成「没有需要同步的改动」；失败的仍留在计划里可重试
    const okAdd = new Set(
      ops.filter((op, i) => op.starred && results[i]?.ok).map((op) => op.repo.full_name.toLowerCase()),
    )
    const okRemove = new Set(
      ops.filter((op, i) => !op.starred && results[i]?.ok).map((op) => op.repo.full_name.toLowerCase()),
    )
    setSyncData((prev) =>
      prev
        ? {
            ...prev,
            target: [
              ...prev.target.filter((r) => !okRemove.has(r.full_name.toLowerCase())),
              ...syncPlan.add.filter((r) => okAdd.has(r.full_name.toLowerCase())),
            ],
          }
        : prev,
    )
    setSyncSummary(summary)
    setSyncRunning(false)
    if (syncTarget === p.accountId && syncPlan.remove.length > 0) {
      let next = folders
      for (const repo of syncPlan.remove) {
        if (next.assign[repo.full_name.toLowerCase()]) next = assignFolder(next, repo.full_name, null)
      }
      if (next !== folders) commitFolders(next)
    }
    await p.onStarSyncFinished?.(syncTarget, summary, syncPlan)
    p.onToast(summary)
    if (syncTarget === p.accountId) void load(true)
  }

  const commitFolders = useCallback(
    (next: StarFolderStore) => {
      setFolders(next)
      writeStarFolders(p.accountId, next)
    },
    [p.accountId],
  )

  /**
   * fresh=true 时绕过缓存，手动刷新用；首次进入直接吃缓存，不再转圈。
   *
   * 「缓存」有两层：
   *  - 进程内 `ResponseCache`：切页签回来不用重拉；
   *  - 冷启动快照：App 被杀之后第一屏也要有东西，否则每次都要等三页网络。
   *    快照只存第一页 60 条，拿到就上屏，网络结果回来再整块替换。
   */
  const load = useCallback(
    async (fresh = false) => {
      const mine = seq.current + 1
      seq.current = mine
      if (!p.client) {
        setRepos([])
        setAllLoaded(true)
        setLoading(false)
        return
      }
      setError(null)
      setMoreError(null)

      if (!fresh && !hasData.current) {
        const snap = await loadStarsSnapshot(p.kv, p.accountId)
        // 等快照的这几毫秒里可能已经切了账号 / 手动刷新过，那这份就不要了
        if (seq.current !== mine) return
        if (snap) {
          setRepos(snap.data)
          // 快照只有第一页，下一页从 2 开始；满页才认为后面还有
          setNextPage(2)
          setAllLoaded(snap.data.length < 50)
          hasData.current = true
        }
      }
      // 已经有快照垫着就不再显示骨架，让列表原地等新数据
      if (!hasData.current) setLoading(true)

      try {
        const acc: Repo[] = []
        // 首屏先拉 3 页：够铺满一屏，也不至于一口气吃掉配额。
        // 第三页满 50 条说明后面还有，留给「加载更多」接着拉。
        let lastFull = false
        for (let page = 1; page <= 3; page += 1) {
          const { data } = await p.client.listStarred(page, 50, fresh)
          // 期间切了账号：这份结果属于上一个账号，丢掉
          if (seq.current !== mine) return
          acc.push(...data)
          lastFull = data.length === 50
          if (!lastFull) break
        }
        setRepos(acc)
        setNextPage(4)
        setAllLoaded(!lastFull)
        hasData.current = true
        if (p.kv && p.accountId) void saveStarsSnapshot(p.kv, p.accountId, acc)
      } catch (err) {
        if (seq.current !== mine) return
        setError((err as Error).message)
      } finally {
        if (seq.current === mine) setLoading(false)
      }
    },
    [p.client, p.kv, p.accountId],
  )

  const loadMore = useCallback(async () => {
    if (!p.client || moreLoading || allLoaded) return
    const mine = seq.current
    setMoreLoading(true)
    setMoreError(null)
    try {
      const { data } = await p.client.listStarred(nextPage, 50)
      if (seq.current !== mine) return
      setRepos((prev) => [...prev, ...data])
      setNextPage((n) => n + 1)
      if (data.length < 50) setAllLoaded(true)
    } catch (err) {
      // 停在原页，再点一次就是重试
      if (seq.current === mine) setMoreError((err as Error).message)
    } finally {
      if (seq.current === mine) setMoreLoading(false)
    }
  }, [p.client, moreLoading, allLoaded, nextPage])

  useEffect(() => {
    void load()
  }, [load])

  /** 搜索先筛一遍；文件夹计数基于搜索结果，chips 上的数字才和列表对得上 */
  const searched = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return repos
    return repos.filter(
      (r) =>
        r.full_name.toLowerCase().includes(q) ||
        (r.description ?? '').toLowerCase().includes(q) ||
        (r.language ?? '').toLowerCase().includes(q),
    )
  }, [repos, query])

  // 选中的文件夹被删掉或换了账号时退回「全部」，不显示空白页
  const activeFolder: FolderSelection =
    folderSel === 'all' || folderSel === 'none' || folders.folders.some((f) => f.id === folderSel)
      ? folderSel
      : 'all'

  const filtered = useMemo(
    () => filterByFolder(folders, searched, activeFolder),
    [folders, searched, activeFolder],
  )
  const counts = useMemo(() => folderCounts(folders, searched), [folders, searched])
  // 建议只在「有分组、且有未归类仓库」时才算；否则每帧都在做无意义的匹配
  const suggestions = useMemo(() => suggestAssignments(folders, searched), [folders, searched])

  const groups = useMemo(() => groupByLanguage(filtered), [filtered])
  const langs = useMemo(() => topLanguages(filtered), [filtered])
  // 选中的语言被搜索条件筛没了就退回全部，避免停在空白页
  const activeLang = lang && langs.includes(lang) ? lang : null
  const shownGroups = activeLang ? groups.filter((g) => g.language === activeLang) : groups

  // 星标仓库多数是英文项目，简介按当前可见的前 30 条机翻
  const descItems = useMemo(() => pickDescItems(filtered, 30), [filtered])
  const descZh = useDescTranslation(descItems, p.descOpts)

  async function unstar(repo: Repo) {
    if (!p.client || busy) return
    setBusy(repo.full_name)
    try {
      await p.client.setStarred(repo.owner, repo.name, false)
      setRepos((prev) => prev.filter((r) => r.full_name !== repo.full_name))
      // 取消 star 后把归类一起清掉：留着的话，哪天重新 star 会莫名其妙回到旧文件夹
      if (folders.assign[repo.full_name.toLowerCase()]) {
        commitFolders(assignFolder(folders, repo.full_name, null))
      }
      p.onUnstarred(repo.full_name)
      p.onToast(`已取消 star ${repo.name}`)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  function repoRow(r: Repo) {
    const zh = descText(descZh, r.full_name)
    const fid = folders.assign[r.full_name.toLowerCase()]
    const fname = fid ? folders.folders.find((f) => f.id === fid)?.name : null
    return (
      <div className="row star-row" key={r.id}>
        <button className="row-hit" onClick={() => p.onOpenRepo(r)}>
          <span className="row-l1">
            <span className="row-owner">{r.owner}/</span>
            <span className="row-name">{r.name}</span>
            {r.archived && <span className="badge archived">Archived</span>}
          </span>
          {(zh ?? r.description) && (
            <span className={`row-desc${zh ? ' with-mark' : ''}`}>
              <span className="desc-text">{zh ?? r.description}</span>
              {zh && <span className="tr-mark">译</span>}
            </span>
          )}
          <span className="row-meta">
            {fname && (
              <span className="row-folder">
                <Icon name="folder" size={10} />
                {fname}
              </span>
            )}
            {r.language && <span>{r.language}</span>}
            <span>★ {r.stargazers_count}</span>
            <span>⑂ {r.forks_count}</span>
            <span>推送于 {relTime(r.pushed_at)}</span>
          </span>
        </button>
        <button
          className="icon-btn"
          aria-label={`把 ${r.full_name} 归类到文件夹`}
          onClick={() => setFolderSheet({ kind: 'assign', repo: r })}
        >
          <Icon name="folder" size={15} />
        </button>
        <button
          className="icon-btn star-on"
          aria-label={`取消 star ${r.full_name}`}
          disabled={busy === r.full_name}
          onClick={() => void unstar(r)}
        >
          {busy === r.full_name ? (
            <span className="spin" style={{ width: 13, height: 13 }} />
          ) : (
            <Icon name="star" size={15} style={{ fill: 'currentColor' }} />
          )}
        </button>
      </div>
    )
  }

  const empty = !loading && !error && filtered.length === 0
  const inFolderView = activeFolder !== 'all' && activeFolder !== 'none'

  return (
    <>
      <div className="topbar">
        <div>
          <div className="page-title">星标</div>
          <div className="page-sub">
            {p.login ? `@${p.login}` : '账号未校验'} · {repos.length} 个仓库
            {groups.length > 0 ? ` · ${groups.length} 种语言` : ''}
          </div>
        </div>
        <div className="spacer" />
        <WatchSearchBtn onClick={ws.show} />
        <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
          <Icon name="refresh" size={17} />
        </button>
      </div>

      <div className="seg" style={{ margin: '10px 16px 8px' }}>
        <button className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
          列表
        </button>
        <button className={view === 'group' ? 'on' : ''} onClick={() => setView('group')}>
          按语言
        </button>
      </div>

      <div className="chips folder-row">
        <button
          className={`chip${activeFolder === 'all' ? ' on' : ''}`}
          onClick={() => setFolderSel('all')}
        >
          全部 {counts.all}
        </button>
        {folders.folders.length > 0 && (
          <button
            className={`chip${activeFolder === 'none' ? ' on' : ''}`}
            onClick={() => setFolderSel(activeFolder === 'none' ? 'all' : 'none')}
          >
            未分类 {counts.none}
          </button>
        )}
        {folders.folders.map((f) => (
          <button
            key={f.id}
            className={`chip${activeFolder === f.id ? ' on' : ''}`}
            onClick={() => setFolderSel(activeFolder === f.id ? 'all' : f.id)}
          >
            {f.name} {counts.byId[f.id] ?? 0}
          </button>
        ))}
        {/*
          自动分类建议（⑪）：只给「未分类」的仓库提，点了才写。
          规则在 star-folders.ts 里，全是本地字段匹配 —— 这里只负责把
          「有几条」摆出来，让用户决定要不要一键归类。
        */}
        {suggestions.length > 0 && (
          <button
            className="chip"
            title={suggestions.map((s) => `${s.repo} → ${s.folderName}（${s.reason}）`).join('\n')}
            onClick={() => {
              const r = applySuggestions(folders, suggestions)
              if (!r.applied) {
                p.onToast('没有可归类的仓库')
                return
              }
              commitFolders(r.store)
              p.onToast(`已按建议归类 ${r.applied} 个`)
            }}
          >
            建议归类 {suggestions.length}
          </button>
        )}
        <button
          className="chip folder-add"
          onClick={() => setFolderSheet({ kind: 'manage' })}
          aria-label="管理文件夹"
        >
          <Icon name="folder" size={12} />
          {folders.folders.length > 0 ? '管理' : '新建'}
        </button>
        {canSync && (
          <button
            className="chip"
            onClick={openSync}
            aria-label="跨账号同步 Star"
            title="把源账号的 Star 差量同步到另一个账号"
          >
            <Icon name="refresh" size={12} />
            同步到其他账号
          </button>
        )}
      </div>

      {syncOpen && (
        <div className="panel" style={{ margin: '8px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <b style={{ fontSize: 13 }}>跨账号同步 Star</b>
            <span className="spacer" />
            <button
              className="icon-btn"
              aria-label="关闭跨账号同步"
              disabled={syncRunning}
              onClick={() => setSyncOpen(false)}
            >
              <Icon name="close" size={14} />
            </button>
          </div>
          <div className="hint" style={{ marginTop: 4 }}>
            默认只补目标账号缺少的 Star；只有勾选移除才会取消目标账号多余的 Star。
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>来源账号（从这里复制 Star）</label>
            <select
              className="input"
              value={syncSource}
              disabled={syncRunning || syncLoading}
              onChange={(e) => {
                const v = e.target.value
                setSyncSource(v)
                if (v === syncTarget) {
                  setSyncTarget(syncAccounts.find((a) => a.id !== v)?.id ?? '')
                }
                setSyncRemove(false)
                resetSyncPreview()
              }}
            >
              {syncAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                  {a.login ? ` (@${a.login})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="field" style={{ marginTop: 10 }}>
            <label>目标账号（把 Star 写入这里）</label>
            <select
              className="input"
              value={syncTarget}
              disabled={syncRunning || syncLoading}
              onChange={(e) => {
                setSyncTarget(e.target.value)
                setSyncRemove(false)
                resetSyncPreview()
              }}
            >
              {syncAccounts
                .filter((a) => a.id !== syncSource)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                    {a.login ? ` (@${a.login})` : ''}
                  </option>
                ))}
            </select>
          </div>

          {syncError && (
            <div className="errline" style={{ marginTop: 8 }}>
              {syncError}
            </div>
          )}

          {syncLoading && <div className="hint" style={{ marginTop: 8 }}>正在读取两边全部 Star，请稍候…</div>}

          {syncData && syncPlan && (
            <>
              {syncData.truncated && (
                <div className="warnbox" style={{ marginTop: 8 }}>
                  <Icon name="warn" size={13} />
                  <span>仓库数量超过一次读取上限，列表没有取全；为避免误删，移除功能已关闭。</span>
                </div>
              )}
              <div className="hint" style={{ marginTop: 8, lineHeight: 1.65 }}>
                来源 {syncData.source.length} 个 · 目标 {syncData.target.length} 个
                <br />
                新增 {syncPlan.add.length} · 移除 {syncPlan.remove.length} · 保留额外 {syncPlan.keep.length} · 两边都有 {syncPlan.same.length}
              </div>
              <label className="hint" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 8 }}>
                <input
                  type="checkbox"
                  checked={syncRemove}
                  disabled={syncRunning || syncData.truncated}
                  onChange={(e) => {
                    setSyncRemove(e.target.checked)
                    setSyncResults([])
                    setSyncSummary(null)
                  }}
                  style={{ marginTop: 1 }}
                />
                <span>
                  同时移除目标账号中源账号没有的 Star（{syncPlan.keep.length + syncPlan.remove.length} 个）
                  {syncRemove && !syncData.truncated ? `；确认后将从 ${syncTargetLabel} 取消这些 Star` : '；默认保留'}
                </span>
              </label>

              {(syncPlan.add.length > 0 || syncPlan.remove.length > 0) && (
                <div
                  className="multi-list"
                  style={{ marginTop: 8, maxHeight: 132, overflowY: 'auto' }}
                  aria-label="同步预览"
                >
                  {syncPlan.add.slice(0, 20).map((r) => (
                    <div
                      key={`add:${r.full_name}`}
                      className="hint mono ellipsis"
                      style={{ padding: '5px 10px', borderBottom: '1px solid var(--line)', color: 'var(--green)' }}
                    >
                      + {r.full_name}
                    </div>
                  ))}
                  {syncPlan.remove.slice(0, 20).map((r) => (
                    <div
                      key={`rm:${r.full_name}`}
                      className="hint mono ellipsis"
                      style={{ padding: '5px 10px', borderBottom: '1px solid var(--line)', color: 'var(--red)' }}
                    >
                      − {r.full_name}
                    </div>
                  ))}
                  {syncPlan.add.length + syncPlan.remove.length > 40 && (
                    <div className="hint" style={{ padding: '5px 10px' }}>
                      还有 {syncPlan.add.length + syncPlan.remove.length - 40} 个未显示
                    </div>
                  )}
                </div>
              )}

              {syncRunning && (
                <>
                  <div className="multi-bar">
                    <span
                      style={{
                        width: `${Math.round((syncProgress.done / Math.max(1, syncProgress.total)) * 100)}%`,
                      }}
                    />
                  </div>
                  <div className="hint" style={{ marginTop: 4 }}>
                    正在同步 {syncProgress.done}/{syncProgress.total}
                    {syncProgress.current ? ` · ${syncProgress.current}` : ''}
                  </div>
                </>
              )}

              {syncResults.length > 0 && (
                <div
                  className="multi-list"
                  style={{ marginTop: 8, maxHeight: 150, overflowY: 'auto' }}
                  aria-live="polite"
                >
                  {syncResults.map((r) => (
                    <div
                      key={r.name}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 10px',
                        borderBottom: '1px solid var(--line)',
                        fontSize: 11.5,
                      }}
                    >
                      <span
                        style={{
                          display: 'inline-flex',
                          flex: 'none',
                          color: r.ok ? 'var(--green)' : 'var(--red)',
                        }}
                      >
                        <Icon name={r.ok ? 'check' : 'close'} size={12} />
                      </span>
                      <span className="mono ellipsis" style={{ flex: 1, minWidth: 0 }}>
                        {r.name}
                      </span>
                      <span className="ellipsis" style={{ flex: 'none', maxWidth: '45%', color: 'var(--text-dim)' }}>
                        {r.text}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {syncSummary && (
                <div className="warnbox" style={{ marginTop: 8 }}>
                  <Icon name="check" size={13} />
                  <span>{syncSummary}</span>
                </div>
              )}
            </>
          )}

          <div className="btnrow" style={{ marginTop: 10, padding: 0 }}>
            <button
              className="btn ghost"
              disabled={syncRunning}
              onClick={() => setSyncOpen(false)}
            >
              关闭
            </button>
            <button
              className="btn primary"
              disabled={
                syncLoading ||
                syncRunning ||
                !syncSource ||
                !syncTarget ||
                syncSource === syncTarget ||
                !p.loadAccountStarred
              }
              onClick={() => void checkSyncDiff()}
            >
              {syncLoading ? '读取中…' : syncData ? '重新检查' : '检查差异'}
            </button>
          </div>
          {syncPlan && (
            <button
              className="btn blue block"
              style={{ marginTop: 8 }}
              disabled={syncRunning || !starSyncPending(syncPlan) || !p.writeStarred}
              onClick={() => void runSync()}
            >
              {syncRunning
                ? `正在同步 ${syncProgress.done}/${syncProgress.total}…`
                : starSyncPending(syncPlan)
                  ? `开始同步（${syncPlan.add.length + syncPlan.remove.length} 个仓库）`
                  : '没有需要同步的改动'}
            </button>
          )}
          {syncRunning && (
            <div className="hint" style={{ marginTop: 6, textAlign: 'center' }}>
              每条单独请求，失败不会中断其它仓库；来源和目标账号的登录身份需与令牌一致。
            </div>
          )}
        </div>
      )}

      <div className={`search${ws.open ? '' : ' ws-folded'}`}>
        <Icon name="search" size={14} />
        <input
          ref={ws.inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onBlur={ws.foldIfEmpty}
          placeholder="搜索星标仓库"
          autoCapitalize="off"
          spellCheck={false}
        />
        {query && (
          <button onClick={() => setQuery('')} aria-label="清空" style={{ color: 'inherit' }}>
            <Icon name="close" size={13} />
          </button>
        )}
      </div>

      {view === 'group' && langs.length > 0 && (
        <div className="chips">
          <button className={`chip${activeLang === null ? ' on' : ''}`} onClick={() => setLang(null)}>
            全部 {filtered.length}
          </button>
          {langs.map((l) => {
            const g = groups.find((x) => x.language === l)
            return (
              <button
                key={l}
                className={`chip${activeLang === l ? ' on' : ''}`}
                onClick={() => setLang(activeLang === l ? null : l)}
              >
                {l} {g?.count ?? 0}
              </button>
            )
          })}
        </div>
      )}

      <div className="page" style={{ marginTop: 0 }}>
        {error && (
          <div className="warnbox" style={{ margin: '12px 16px 0' }}>
            <Icon name="warn" size={14} />
            <span>{error}</span>
          </div>
        )}

        {loading && repos.length === 0 && <div className="empty">正在读取星标…</div>}

        {empty && (
          <div className="empty">
            <b>
              {query
                ? '没有匹配的仓库'
                : inFolderView
                  ? '这个文件夹还是空的'
                  : activeFolder === 'none'
                    ? '所有仓库都归好类了'
                    : '还没有 star 过仓库'}
            </b>
            {query
              ? '换个关键词试试。'
              : inFolderView
                ? '在列表里点每行右侧的文件夹图标，就能把它放进来。'
                : activeFolder === 'none'
                  ? '去上面的文件夹里看看。'
                  : '在仓库详情里点「Star 该仓库」，这里就会出现。'}
          </div>
        )}

        {view === 'list' && filtered.length > 0 && (
          <div className="rows">{filtered.map(repoRow)}</div>
        )}

        {/* 出错时列表是空的，这时再挂一个「加载更多（已有 0 个）」只会让人以为是分页问题 */}
        {view === 'list' && !error && filtered.length > 0 && !allLoaded && (
          <button
            className="btn ghost block"
            style={{ marginTop: 10 }}
            onClick={() => void loadMore()}
            disabled={moreLoading}
          >
            {moreLoading ? '加载中…' : moreError ? '加载失败，点此重试' : `加载更多（已有 ${repos.length} 个）`}
          </button>
        )}
        {view === 'list' && allLoaded && repos.length > 150 && (
          <div className="hint" style={{ textAlign: 'center', marginTop: 10 }}>
            已是全部 {repos.length} 个星标仓库
          </div>
        )}

        {view === 'group' &&
          shownGroups.map((g) => (
            <div className="lang-group" key={g.language}>
              <div className="lang-head">
                <b>{g.language}</b>
                <span>{g.count} 个</span>
                <span className="lang-stars">共 ★ {g.stars}</span>
              </div>
              <div className="rows">{g.repos.map(repoRow)}</div>
            </div>
          ))}
        <div style={{ height: 16 }} />
      </div>

      {folderSheet && (
        <StarFolderSheet
          store={folders}
          initial={folderSheet.kind}
          {...(folderSheet.kind === 'assign' ? { fullName: folderSheet.repo.full_name } : {})}
          counts={counts}
          onChange={commitFolders}
          onClose={() => setFolderSheet(null)}
          onToast={p.onToast}
        />
      )}
    </>
  )
}
