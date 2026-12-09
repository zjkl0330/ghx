import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { GitHubError, type GitHubClient } from '../lib/api'
import { compactNumber, relTime } from '../lib/format'
import { normalizeRepo, type RawRepo } from '../lib/repos'
import {
  buildDashboard,
  contributionGrid,
  dayBreakdown,
  mergeEvents,
  topRepos,
  type ContributionGrid as GridData,
  type DashboardData,
  type DayBreakdown,
  type DayBucket,
  type GhEvent,
  type LangSlice,
  type RepoRank,
  type TopicRepo,
} from '../lib/stats'
import type { Repo } from '../lib/types'
import { PageState } from './PageHeader'
import { Icon } from './icons'
import { langColor } from '../lib/lang-color'
import { loadDashSnapshot, peekDashSnapshot, saveDashSnapshot } from '../lib/dashCache'
import type { KV } from '../lib/storage'

const REPO_PAGE = 100
const REPO_MAX_PAGES = 3
const EVENT_PAGE = 100
const EVENT_MAX_PAGES = 3
/** 可选的活动窗口。90 天是事件流能覆盖的上限，再长就是编数据了 */
const WINDOWS = [
  { days: 14, label: '14 天' },
  { days: 30, label: '30 天' },
  { days: 90, label: '90 天' },
] as const
const DEFAULT_WINDOW = 14
/** Star 排行默认露几条；展开后是全量（受仓库分页上限约束） */
const STAR_PREVIEW = 5
/** 展开列表最多画多少行。仓库本来就只拉了 300 个，够用 */
const STAR_MAX = 300


/** 当前时区的偏移分钟数（东八区 480）。stats 里的日切按它算 */
function tzOffset(): number {
  return -new Date().getTimezoneOffset()
}

interface RawUser {
  login: string
  name: string | null
  followers: number
  following: number
  public_repos: number
  public_gists: number
  created_at: string
}

interface Loaded {
  repos: Repo[]
  events: GhEvent[]
  user: RawUser
  /** 仓库列表是否被页数上限截断 —— 截断了就要说明「只统计了前 N 个」 */
  reposTruncated: boolean
  /** 事件流是否被截断。和仓库分开记：两件事的说明文字不一样 */
  eventsTruncated: boolean
}

/**
 * 数据看板。
 *
 * 只用两个接口：`/user/repos` 与 `/users/{login}/events`。两个都是分页 100，
 * 各最多拉 3 页（300 条）—— 再多就会打满 5000 次/小时的配额，
 * 而看板这种东西一天看不了几次，不值得为了「全量准确」把配额烧光。
 *
 * 拉过的路径会进 client 的请求缓存（`/user/repos` 60 秒），
 * 所以来回进出看板不会重复打网络。
 */
export function DashboardPage(p: {
  client: GitHubClient | null
  login: string | null
  /** 顶部账号切换后的口径：不是本人时隐藏私有仓库相关统计 */
  isSelf: boolean
  /** 冷启动快照的存储与归属账号。缺了只是每次多等几秒，功能不变 */
  kv?: KV | null
  tokenId?: string | null
  /** 作为二级页面时给返回按钮；作为底栏页签时不给 */
  onBack?: () => void
  onOpenRepo: (full: string) => void
  /** 点「已归档」直接跳到列表的归档档 —— 知道有几个却找不到，比不知道更难受 */
  onOpenArchived?: () => void
}) {
  /**
   * App 解锁时预热过的快照。同步取 —— 取到就直接画数字，
   * 第一帧不会出现「正在加载 …」再被内容替换。
   */
  const seed = peekDashSnapshot(p.tokenId)
  const [data, setData] = useState<Loaded | null>(() =>
    seed
      ? {
          user: seed.data.user as RawUser,
          repos: seed.data.repos,
          events: seed.data.events,
          reposTruncated: seed.data.reposTruncated,
          eventsTruncated: seed.data.eventsTruncated,
        }
      : null,
  )
  const [loading, setLoading] = useState(!seed)
  const [error, setError] = useState<string | null>(null)
  const [windowDays, setWindowDays] = useState(DEFAULT_WINDOW)
  /**
   * 点中的那一天。默认「今天」，但用户点过之后要保持 —— 刷新数据时
   * 如果选中的日子还在格子里就留着，不把人家刚点开的明细关掉。
   */
  const [selDay, setSelDay] = useState<string | null>(null)
  const [starAll, setStarAll] = useState(false)
  /** 「有话题」那一格点开后，把仓库列表摊在格子下面 */
  const [topicOpen, setTopicOpen] = useState(false)
  /** 明细容器：点格子后把它带进视口，省得「点了但什么也没看见」 */
  const dayRef = useRef<HTMLDivElement | null>(null)
  /** 这一屏是否已经有内容（快照或网络）。有的话刷新时不再显示骨架 */
  const hasData = useRef(!!seed)
  /** 切账号后旧响应不能盖新账号的统计，和列表页同一个道理 */
  const seq = useRef(0)

  const load = useCallback(
    async (fresh = false) => {
      if (!p.client || !p.login) {
        setLoading(false)
        return
      }
      const mine = seq.current + 1
      seq.current = mine
      setError(null)

      if (!fresh && !hasData.current) {
        const snap = await loadDashSnapshot(p.kv, p.tokenId)
        if (seq.current !== mine) return
        if (snap) {
          setData({
            user: snap.data.user as RawUser,
            repos: snap.data.repos,
            events: snap.data.events,
            reposTruncated: snap.data.reposTruncated,
            eventsTruncated: snap.data.eventsTruncated,
          })
          hasData.current = true
        }
      }
      // 快照已经上屏就不再转圈，让数字原地等新数据
      if (!hasData.current) setLoading(true)

      try {
        const [userRes, repos, events] = await Promise.all([
          p.client.request<RawUser>('/user', {}, { fresh }),
          loadRepos(p.client, fresh),
          loadEvents(p.client, p.login, fresh),
        ])
        if (seq.current !== mine) return
        const next: Loaded = {
          user: userRes.data,
          repos: repos.list,
          events: events.list,
          reposTruncated: repos.truncated,
          eventsTruncated: events.truncated,
        }
        setData(next)
        hasData.current = true
        void saveDashSnapshot(p.kv, p.tokenId, next)
        // 配额在这里顺手更新一次，顶部进度条用的是 client.rate 的实时值
      } catch (err) {
        if (seq.current !== mine) return
        const status = err instanceof GitHubError ? err.status : 0
        setError(
          status === 403
            ? '配额用完了，等重置后再刷新'
            : status === 401
              ? '令牌已失效，请重新导入'
              : (err as Error).message,
        )
      } finally {
        if (seq.current === mine) setLoading(false)
      }
    },
    [p.client, p.login, p.kv, p.tokenId],
  )

  useEffect(() => {
    void load()
  }, [load])

  /**
   * 换账号先清场。
   *
   * 统计是按账号算的，切过去之后顶部已经写着 @B，数字还是 @A 的 ——
   * 等新数据回来才换就有一段时间在骗人。宁可先空一屏。
   */
  const lastToken = useRef(p.tokenId)
  useEffect(() => {
    if (lastToken.current === p.tokenId) return
    lastToken.current = p.tokenId
    seq.current += 1
    hasData.current = false
    setData(null)
    setError(null)
    setLoading(true)
  }, [p.tokenId])

  const dash = useMemo<DashboardData | null>(() => {
    if (!data) return null
    return buildDashboard(data.repos, data.events, {
      days: windowDays,
      offsetMinutes: tzOffset(),
      staleDays: 90,
      langLimit: 6,
    })
  }, [data, windowDays])

  // 贡献日历固定 13 周（91 天），不跟窗口切换：格子图看的是「长期习惯」，
  // 14 天的格子图只有两列，什么也看不出来
  const grid = useMemo<GridData | null>(() => {
    if (!data) return null
    return contributionGrid(data.events, { weeks: 13, offsetMinutes: tzOffset() })
  }, [data])

  /**
   * 格子里「今天」那一格。
   *
   * 不能直接用 `new Date()` 算：格子按本地日切，最后一列最后一个非 future
   * 的格子就是今天，跟图上的位置天然一致。用系统时间另算一遍，跨零点时
   * 会出现「明细是今天、描边落在昨天」。
   */
  const todayCell = useMemo<string | null>(() => {
    if (!grid) return null
    const flat = grid.weeks.flat()
    for (let i = flat.length - 1; i >= 0; i -= 1) {
      if (!flat[i].future) return flat[i].date
    }
    return null
  }, [grid])

  /** 选中的日子还可能被刷新挤掉（跨天、换账号），不在格子里就退回今天 */
  const activeDay = useMemo<string | null>(() => {
    if (!grid) return null
    if (selDay && grid.weeks.some((w) => w.some((c) => c.date === selDay && !c.future))) {
      return selDay
    }
    return todayCell
  }, [grid, selDay, todayCell])

  const gridDay = useMemo<DayBreakdown | null>(() => {
    if (!data || !activeDay) return null
    return dayBreakdown(data.events, activeDay, tzOffset())
  }, [data, activeDay])

  /**
   * 点完格子把明细带进视口。
   *
   * 明细就贴在格子下面，但手机屏幕上格子常常落在下半屏，点完那一行是看不见的，
   * 观感就是「点了没反应」。`block: 'nearest'` 只在真的看不见时滚最小距离，
   * 已经在视口里就一动不动；不用平滑滚动 —— 动效关闭时不该还有东西在动。
   * 只在 selDay 非空时触发，首次进页面默认选中今天不会把页面拽走。
   */
  useEffect(() => {
    if (!selDay) return
    dayRef.current?.scrollIntoView({ block: 'nearest', behavior: 'auto' })
  }, [selDay])

  /** Star 排行：预置 5 条，展开时给全量（只算 star > 0 的仓库） */
  const starList = useMemo<RepoRank[]>(
    () => (data ? topRepos(data.repos, 'stars', STAR_MAX) : []),
    [data],
  )

  /*
   * 配额只认**令牌**那一份。
   *
   * `client.rate` 是「最近一次请求」的额度，匿名优先之后它经常是匿名的 60 次/小时 ——
   * 拿它当账号配额显示，用户会看到自己的 5000 次突然变成 59。
   * 匿名那份单独藏在 `client.quota.anon`，界面上不摆，它是内部账。
   */
  const rate = p.client?.quota.token ?? p.client?.rate ?? null

  return (
    <>
      <div className="topbar">
        {p.onBack && (
          <button className="icon-btn" onClick={p.onBack} aria-label="返回">
            <Icon name="back" size={18} />
          </button>
        )}
        <div style={{ minWidth: 0 }}>
          <div className="page-title">数据看板</div>
          <div className="page-sub ellipsis">
            {p.login ? `@${p.login}` : '还没有账号'}
            {dash ? ` · 近 ${windowDays} 天` : ''}
          </div>
        </div>
        <div className="spacer" />
        <button className="icon-btn" onClick={() => void load(true)} aria-label="刷新">
          <Icon name="refresh" size={17} />
        </button>
      </div>

      <div className="page" style={{ marginTop: 0 }}>
        <PageState loading={loading && !data} error={error} onRetry={() => void load(true)} />

        {!p.login && !loading && (
          <div className="empty">导入令牌后才能看到账号数据</div>
        )}

        {dash && data && (
          <>
            <div className="dash-kpi">
              <div className="dash-kpi-cell">
                <b>{compactNumber(dash.counts.total)}</b>
                <span>仓库</span>
                <i>
                  公开 {dash.counts.public} · 私有 {dash.counts.private}
                </i>
              </div>
              <div className="dash-kpi-cell">
                <b>{compactNumber(dash.counts.stars)}</b>
                <span>Star 总数</span>
                <i>中位 {dash.medianStars} / 仓</i>
              </div>
              <div className="dash-kpi-cell">
                <b>{compactNumber(dash.totals.commits)}</b>
                <span>事件里的提交</span>
                <i>
                  覆盖 {dash.coveredDays} 天 · 日均 {dash.commitsPerDay}
                </i>
              </div>
              <div className="dash-kpi-cell">
                <b>{dash.streak}</b>
                <span>连续活跃天数</span>
                <i>{dash.totals.repos} 个仓库动过</i>
              </div>
            </div>

            <div className="usec-head" style={{ margin: '18px 16px 8px' }}>
              <span className="section-title" style={{ margin: 0 }}>
                活动
              </span>
              <div className="chips" style={{ margin: 0 }}>
                {WINDOWS.map((w) => (
                  <button
                    key={w.days}
                    className={`chip${windowDays === w.days ? ' on' : ''}`}
                    onClick={() => setWindowDays(w.days)}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="panel dash-panel">
              <ActivityChart days={dash.days} />
              <div className="dash-axis">
                <span>{shortDay(dash.days[0]?.date)}</span>
                <span>{shortDay(dash.days[Math.floor(dash.days.length / 2)]?.date)}</span>
                <span>今天</span>
              </div>
              <div className="dash-legend">
                <span>
                  <i className="dash-dot" style={{ background: 'rgb(var(--accent-rgb))' }} />
                  提交 {dash.totals.commits}
                </span>
                <span>
                  <i className="dash-dot" style={{ background: 'rgb(var(--chart-issue-rgb))' }} />
                  Issue {dash.totals.issues}
                </span>
                <span>
                  <i className="dash-dot" style={{ background: 'rgb(var(--chart-pull-rgb))' }} />
                  PR {dash.totals.pulls}
                </span>
              </div>
            </div>

            {grid && (
              <>
                <div className="usec-head" style={{ margin: '18px 16px 8px' }}>
                  <span className="section-title" style={{ margin: 0 }}>
                    贡献日历
                  </span>
                  <span className="hint" style={{ margin: 0 }}>
                    近 13 周
                  </span>
                </div>
                <div className="panel">
                  <ContributionGrid
                    grid={grid}
                    selected={activeDay}
                    onSelect={setSelDay}
                  />
                  <div className="cgrid-foot">
                    <span>
                      共 <b>{grid.total}</b> 次
                    </span>
                    <span>
                      活跃 <b>{grid.activeDays}</b> 天
                    </span>
                    <span>
                      最多一天 <b>{grid.max}</b> 次
                    </span>
                  </div>
                  <div ref={dayRef}>
                    {gridDay && (
                      <DayDetail
                        day={gridDay}
                        isToday={gridDay.date === todayCell}
                        onOpenRepo={p.onOpenRepo}
                      />
                    )}
                  </div>
                  <div className="hint" style={{ marginTop: 8 }}>
                    点格子看当天动了哪些仓库。格子来自公开事件流（上限 90 天 / 300 条），与 GitHub 主页那张贡献图口径不同，
                    数字对不上是正常的 —— 那张含私有贡献，只有 GraphQL 拿得到。
                  </div>
                </div>
              </>
            )}

            <div className="section-title">语言分布</div>
            <div className="panel">
              {dash.langs.length === 0 ? (
                <div className="empty" style={{ padding: '18px 0' }}>
                  仓库都没标语言，GitHub 那边统计不出来
                </div>
              ) : (
                <div className="dash-langs">
                  {dash.langs.map((l) => (
                    <LangRow key={l.language} slice={l} />
                  ))}
                </div>
              )}
            </div>

            <div className="section-title">
              Star 排行
              {starList.length > STAR_PREVIEW && (
                <button className="linkbtn" onClick={() => setStarAll((v) => !v)}>
                  {starAll ? '收起' : `全部 ${starList.length} 个 ›`}
                </button>
              )}
            </div>
            <div className="panel">
              {starList.length === 0 ? (
                <div className="empty" style={{ padding: '16px 0' }}>
                  {p.isSelf ? '你的仓库还没有被 star' : '这个账号的仓库还没有 star'}
                </div>
              ) : (
                <>
                  <div className="dash-ranks">
                    {(starAll ? starList : starList.slice(0, STAR_PREVIEW)).map((r, i) => (
                      <RankRow
                        key={r.fullName}
                        rank={i + 1}
                        repo={r}
                        max={starList[0].stars}
                        unit="★"
                        onOpen={() => p.onOpenRepo(r.fullName)}
                      />
                    ))}
                  </div>
                  <div className="hint" style={{ marginTop: 6 }}>
                    {starAll
                      ? `共 ${starList.length} 个仓库有 star，按 star 数排序（含 fork）。`
                      : `只列前 ${Math.min(STAR_PREVIEW, starList.length)} 个，按 star 数排序（含 fork）。`}
                    {data.reposTruncated ? ' 仓库只统计了前 300 个，更下面的看仓库列表。' : ''}
                  </div>
                </>
              )}
            </div>

            <div className="section-title">最近推送</div>
            <div className="panel">
              {dash.recent.length === 0 ? (
                <div className="empty" style={{ padding: '18px 0' }}>
                  还没有推送记录
                </div>
              ) : (
                <div className="dash-recent">
                  {dash.recent.map((r) => (
                    <button key={r.fullName} className="dash-recent-row" onClick={() => p.onOpenRepo(r.fullName)}>
                      <Icon name="repo" size={14} />
                      <span className="ellipsis">{r.name}</span>
                      <i>{relTime(r.pushedAt)}</i>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="section-title">仓库构成</div>
            <div className="panel">
              <div className="dash-split">
                <SplitBar
                  parts={[
                    { label: '源仓库', value: dash.counts.source, tone: 'accent' },
                    { label: 'fork', value: dash.counts.fork, tone: 'dim' },
                  ]}
                />
                <div className="dash-facts">
                  <div
                    onClick={p.onOpenArchived}
                    style={p.onOpenArchived && dash.counts.archived > 0 ? { cursor: 'pointer' } : undefined}
                  >
                    <b>{dash.counts.archived}</b>
                    <span>已归档{dash.counts.archived > 0 && p.onOpenArchived ? ' ›' : ''}</span>
                  </div>
                  <button
                    className={`dash-fact${topicOpen ? ' on' : ''}`}
                    onClick={() => setTopicOpen((v) => !v)}
                    aria-expanded={topicOpen}
                    disabled={dash.counts.withTopics === 0}
                  >
                    <b>{dash.counts.withTopics}</b>
                    <span>有话题{dash.counts.withTopics > 0 ? (topicOpen ? ' ▾' : ' ›') : ''}</span>
                  </button>
                  <div>
                    <b>{dash.stale}</b>
                    <span>90 天没动</span>
                  </div>
                </div>
                {topicOpen && (
                  <div className="dash-topics">
                    {dash.topicRepos.length === 0 ? (
                      <div className="hint" style={{ margin: 0 }}>
                        没有仓库标了话题。仓库页右上角进设置，可以给仓库补上。
                      </div>
                    ) : (
                      <>
                        {dash.topicRepos.map((r) => (
                          <TopicRow key={r.fullName} repo={r} onOpen={() => p.onOpenRepo(r.fullName)} />
                        ))}
                        <div className="hint" style={{ margin: '8px 0 0' }}>
                          共 {dash.topicRepos.length} 个，按最近推送排序。
                          {data.reposTruncated
                            ? ` 仓库只统计了前 ${REPO_PAGE * REPO_MAX_PAGES} 个，更下面的没算进来。`
                            : ''}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {rate && (
              <>
                <div className="section-title">接口配额</div>
                <div className="panel">
                  <div className="dash-quota">
                    <div className="dash-quota-head">
                      <b>
                        {compactNumber(rate.remaining)} / {compactNumber(rate.limit)}
                      </b>
                      <span>剩余 · 每小时重置</span>
                    </div>
                    <div className="dash-track">
                      <div
                        className="dash-track-fill"
                        style={{ width: `${Math.max(2, (rate.remaining / Math.max(1, rate.limit)) * 100)}%` }}
                      />
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="hint" style={{ padding: '10px 16px 30px' }}>
              活动数据来自 GitHub 的公开事件流，只保留最近 90 天、最多 {EVENT_PAGE * EVENT_MAX_PAGES} 条，
              所以窗口拉到 90 天时，最早那几天可能本来就没覆盖到。
              提交数按推送里去重后的提交计，不是人工逐个 commit。
              {data.eventsTruncated
                ? ` 事件流已取到 ${EVENT_PAGE * EVENT_MAX_PAGES} 条上限，更早的活动不会再计入。`
                : ''}
              {data.reposTruncated
                ? ` 仓库只统计了前 ${REPO_PAGE * REPO_MAX_PAGES} 个（按最近推送排序），总数以顶部「仓库」指标为准。`
                : ''}
              {!p.isSelf ? ' 不是当前登录账号，私有仓库看不到。' : ''}
            </div>
          </>
        )}
      </div>
    </>
  )
}

async function loadRepos(client: GitHubClient, fresh: boolean) {
  const list: Repo[] = []
  let truncated = false
  for (let page = 1; page <= REPO_MAX_PAGES; page += 1) {
    const query = new URLSearchParams({
      per_page: String(REPO_PAGE),
      page: String(page),
      sort: 'pushed',
      direction: 'desc',
      // 与仓库列表同一口径：自己名下的、被邀请协作的、组织里的都算
      affiliation: 'owner,collaborator,organization_member',
    })
    const res = await client.request<RawRepo[]>(`/user/repos?${query.toString()}`, {}, { fresh })
    const batch = (res.data ?? []).map(normalizeRepo)
    list.push(...batch)
    if (batch.length < REPO_PAGE) return { list, truncated }
    if (page === REPO_MAX_PAGES) truncated = true
  }
  return { list, truncated }
}

async function loadEvents(client: GitHubClient, login: string, fresh: boolean) {
  let list: GhEvent[] = []
  let truncated = false
  for (let page = 1; page <= EVENT_MAX_PAGES; page += 1) {
    const res = await client.request<GhEvent[]>(
      `/users/${encodeURIComponent(login)}/events?per_page=${EVENT_PAGE}&page=${page}`,
      {},
      { fresh },
    )
    const merged = mergeEvents(list, res.data ?? [])
    list = merged.list
    // 用「本页新增数」而不是响应条数判断有没有下一页
    if (merged.added < EVENT_PAGE) return { list, truncated }
    if (page === EVENT_MAX_PAGES) truncated = true
  }
  return { list, truncated }
}

/** "2026-11-14" → "11-14" */
function shortDay(date: string | undefined): string {
  if (!date) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return m ? `${m[2]}-${m[3]}` : date
}

/**
 * 贡献日历格子图。
 *
 * 用 SVG 而不是 div 网格：格子必须是正方形，div 铺满宽度会变成长条；
 * SVG 的 viewBox 能保证任何屏宽下都等比缩放。
 * `fill` 直接用 CSS 变量，颜色跟着主题与强调色走，不写死。
 *
 * 每个格子是按钮：手机上没有 hover，只靠 `<title>` 等于「哪天的数据都看不了」。
 * 点一下选中，明细显示在下面；键盘用方向键在格子上走（左右一天、上下七天），
 * 采用 roving tabindex —— 91 个格子各占一个 Tab 位，键盘用户要按 91 次才能过去。
 */
function ContributionGrid(p: {
  grid: GridData
  selected: string | null
  onSelect: (date: string) => void
}) {
  const CELL = 13
  const GAP = 3
  const W = p.grid.weeks.length * (CELL + GAP) - GAP
  const H = 7 * (CELL + GAP) - GAP
  const flat = p.grid.weeks.flat()
  const svgRef = useRef<SVGSVGElement | null>(null)

  /**
   * 选中变了就把焦点搬过去。
   *
   * 不搬的话焦点会留在旧格子上：按两次方向键，第二次的起点还是旧日期，
   * 结果是「连按 ←← 只退了一天」或者跳到不相干的日子 —— 事件处理器拿的是
   * 焦点所在格子的日期，而不是当前选中的日期。
   *
   * 只在焦点已经在这张图里时搬：用户点完格子又去点搜索框，不能被拽回来。
   */
  useEffect(() => {
    if (!p.selected) return
    const svg = svgRef.current
    if (!svg || !svg.contains(document.activeElement)) return
    const el = svg.querySelector<SVGRectElement>(`[data-date="${p.selected}"]`)
    el?.focus({ preventScroll: true })
  }, [p.selected])

  /** 方向键按「天」走；落到未来格（今天之后）就停住，不让人选到不存在的日子 */
  const step = (from: string, delta: number) => {
    const i = flat.findIndex((c) => c.date === from)
    if (i < 0) return
    const j = i + delta
    if (j < 0 || j >= flat.length || flat[j].future) return
    p.onSelect(flat[j].date)
  }

  const onKey = (e: ReactKeyboardEvent<SVGRectElement>, date: string) => {
    const delta =
      e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -7 : e.key === 'ArrowDown' ? 7 : 0
    if (!delta) return
    e.preventDefault()
    // 起点用「选中的那天」而不是焦点所在格：两者短暂不同步时不会多跳一格
    step(p.selected ?? date, delta)
  }

  return (
    <svg
      ref={svgRef}
      className="cgrid"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid meet"
      role="group"
      aria-label={`近 ${p.grid.weeks.length} 周贡献格子图，共 ${p.grid.total} 次活动。点格子看当天明细`}
    >
      {p.grid.weeks.map((week, wi) =>
        week.map((c, di) => {
          const on = c.date === p.selected
          const x = wi * (CELL + GAP)
          const y = di * (CELL + GAP)
          if (c.future) {
            return (
              <rect
                key={c.date}
                className="cgrid-cell future"
                x={x}
                y={y}
                width={CELL}
                height={CELL}
                rx={2.5}
                fill="none"
                stroke="currentColor"
                strokeOpacity={0.1}
                strokeDasharray="2 2"
                strokeWidth={1}
              />
            )
          }
          return (
            <rect
              key={c.date}
              data-date={c.date}
              className={`cgrid-cell${on ? ' on' : ''}`}
              x={x}
              y={y}
              width={CELL}
              height={CELL}
              rx={2.5}
              fill={`var(--grid-${c.level})`}
              tabIndex={on ? 0 : -1}
              role="button"
              aria-label={`${c.date}，${c.count} 次活动`}
              aria-pressed={on}
              onClick={() => p.onSelect(c.date)}
              onKeyDown={(e) => onKey(e, c.date)}
            >
              <title>{`${c.date} · ${c.count} 次`}</title>
            </rect>
          )
        }),
      )}
    </svg>
  )
}

const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']

/** "2026-11-28" → "11-28 周五" */
function dayLabel(date: string): string {
  const t = Date.parse(`${date}T00:00:00Z`)
  if (Number.isNaN(t)) return date
  return `${date.slice(5)} 周${WEEKDAY[new Date(t).getUTCDay()]}`
}

/**
 * 选中那一天的明细：按类型拆开 + 当天动过的仓库。
 *
 * 仓库最多列 5 个 —— 一天推 20 个仓库的人不少，全列出来会把下面的说明挤到
 * 好几屏之外。剩下的给个数，想看全的去仓库列表。
 */
function DayDetail(p: {
  day: DayBreakdown
  isToday: boolean
  onOpenRepo: (full: string) => void
}) {
  const MAX = 5
  const shown = p.day.repos.slice(0, MAX)
  const rest = p.day.repos.length - shown.length
  return (
    <div className="cgrid-day" aria-live="polite">
      <div className="cgrid-day-head">
        <b>{dayLabel(p.day.date)}</b>
        {p.isToday && <em className="cgrid-today">今天</em>}
        <span className="spacer" />
        <span className="cgrid-day-total">{p.day.total > 0 ? `${p.day.total} 次` : '无活动'}</span>
      </div>

      {p.day.total > 0 && (
        <div className="cgrid-kinds">
          {p.day.commits > 0 && (
            <span>
              <i className="k-commit" />
              提交 {p.day.commits}
            </span>
          )}
          {p.day.issues > 0 && (
            <span>
              <i className="k-issue" />
              Issue {p.day.issues}
            </span>
          )}
          {p.day.pulls > 0 && (
            <span>
              <i className="k-pull" />
              PR {p.day.pulls}
            </span>
          )}
          {p.day.other > 0 && (
            <span>
              <i className="k-other" />
              其它 {p.day.other}
            </span>
          )}
        </div>
      )}

      {shown.length > 0 && (
        <div className="cgrid-repos">
          {shown.map((r) => (
            <button key={r.fullName} className="cgrid-repo" onClick={() => p.onOpenRepo(r.fullName)}>
              <Icon name="repo" size={12} />
              <span className="ellipsis">{r.fullName}</span>
              <i>{r.total} 次</i>
            </button>
          ))}
        </div>
      )}

      {rest > 0 && (
        <div className="hint" style={{ marginTop: 6 }}>
          还有 {rest} 个仓库，这里只列当天活动最多的 {MAX} 个。
        </div>
      )}
      {p.day.total === 0 && (
        <div className="hint" style={{ marginTop: 6 }}>
          这天在公开事件流里没有记录。也可能是更早的活动被 300 条上限挤掉了。
        </div>
      )}
    </div>
  )
}

/**
 * 堆叠柱状图。
 *
 * 用 SVG 手绘而不是引图表库：整个看板只有这一张图，
 * 一个 recharts 进来就是 100KB+，比整个 App 的 JS 都大。
 * 柱子只画形状，日期标签放在 HTML 里 —— 这样 viewBox 拉伸时文字不会一起变形。
 */
function ActivityChart({ days }: { days: DayBucket[] }) {
  const W = 300
  const H = 88
  const GAP = 3
  const bw = (W - GAP * Math.max(0, days.length - 1)) / Math.max(1, days.length)
  const max = Math.max(1, ...days.map((d) => d.total))
  const usable = H - 8

  return (
    <svg
      className="dash-chart"
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`近 ${days.length} 天活动柱状图`}
    >
      <line
        x1={0}
        y1={H - 0.5}
        x2={W}
        y2={H - 0.5}
        stroke="currentColor"
        strokeOpacity={0.16}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {days.map((d, i) => {
        const x = i * (bw + GAP)
        const scale = d.total === 0 ? 0 : Math.max(2, (d.total / max) * usable)
        // 堆叠顺序：提交在下、Issue 中、PR 上。段高按各自占比切，最小 1px 免得消失
        const seg = (v: number) => (d.total === 0 ? 0 : Math.max(v > 0 ? 1 : 0, (v / d.total) * scale))
        const hCommits = seg(d.commits)
        const hIssues = seg(d.issues)
        const hPulls = seg(d.pulls)
        const bottom = H - 1
        const isToday = i === days.length - 1
        return (
          <g key={d.date} opacity={isToday ? 1 : 0.92}>
            {d.total === 0 && (
              <rect x={x} y={bottom - 2} width={bw} height={2} fill="currentColor" opacity={0.1} />
            )}
            {hCommits > 0 && (
              <rect
                x={x}
                y={bottom - hCommits}
                width={bw}
                height={hCommits}
                fill="rgb(var(--accent-rgb))"
              />
            )}
            {hIssues > 0 && (
              <rect
                x={x}
                y={bottom - hCommits - hIssues}
                width={bw}
                height={hIssues}
                fill="rgb(var(--chart-issue-rgb))"
              />
            )}
            {hPulls > 0 && (
              <rect
                x={x}
                y={bottom - hCommits - hIssues - hPulls}
                width={bw}
                height={hPulls}
                fill="rgb(var(--chart-pull-rgb))"
              />
            )}
          </g>
        )
      })}
    </svg>
  )
}

function LangRow({ slice }: { slice: LangSlice }) {
  const color = langColor(slice.language)
  // 「其它 N 种」没有对应语言色，用中性色
  const isOther = slice.language.startsWith('其它 ')
  return (
    <div className="dash-lang">
      <span className="dash-lang-name ellipsis">
        <i className="dot" style={{ background: isOther ? 'var(--text-dim)' : color }} />
        {slice.language}
      </span>
      <span className="dash-lang-track">
        <i
          style={{
            width: `${Math.max(3, slice.ratio * 100)}%`,
            background: isOther ? 'var(--text-dim)' : color,
            opacity: isOther ? 0.5 : 0.85,
          }}
        />
      </span>
      <span className="dash-lang-num">
        <b>{slice.count}</b>
        <em>{Math.round(slice.ratio * 100)}%</em>
      </span>
    </div>
  )
}

/**
 * 「有话题」点开后的一行。
 *
 * 只露前三个话题：`mtk-secureboot-case-study` 有十个，全铺开一行能占三行，
 * 把下面的仓库挤走。剩下的给个 +N，想看全的点进仓库，话题就在标题下面。
 */
function TopicRow(p: { repo: TopicRepo; onOpen: () => void }) {
  const MAX = 3
  const shown = p.repo.topics.slice(0, MAX)
  const rest = p.repo.topics.length - shown.length
  return (
    <button className="dash-topic" onClick={p.onOpen}>
      <span className="dash-topic-main">
        <b className="ellipsis">{p.repo.fullName}</b>
        <span className="dash-topic-tags">
          {shown.map((t) => (
            <em key={t}>#{t}</em>
          ))}
          {rest > 0 && <em className="more">+{rest}</em>}
        </span>
      </span>
      <Icon name="chevron" size={13} className="dash-topic-chev" />
    </button>
  )
}

function RankRow(p: {  rank: number
  repo: RepoRank
  max: number
  unit: string
  onOpen: () => void
}) {
  const ratio = p.max > 0 ? p.repo.stars / p.max : 0
  return (
    <button className="dash-rank" onClick={p.onOpen}>
      <span className="dash-rank-no">{p.rank}</span>
      <span className="dash-rank-main">
        <span className="ellipsis">{p.repo.fullName}</span>
        <i className="dash-rank-track">
          <i style={{ width: `${Math.max(2, ratio * 100)}%` }} />
        </i>
      </span>
      <span className="dash-rank-num">
        {p.unit} {compactNumber(p.repo.stars)}
      </span>
    </button>
  )
}

function SplitBar(p: { parts: { label: string; value: number; tone: 'accent' | 'dim' }[] }) {
  const total = p.parts.reduce((s, x) => s + x.value, 0)
  return (
    <div className="dash-splitbar">
      <div className="dash-split-track">
        {total === 0 ? (
          <i style={{ width: '100%', background: 'var(--line)' }} />
        ) : (
          p.parts.map((x) =>
            x.value === 0 ? null : (
              <i
                key={x.label}
                style={{
                  width: `${(x.value / total) * 100}%`,
                  background:
                    x.tone === 'accent' ? 'rgba(var(--accent-rgb), 0.85)' : 'rgba(var(--text-dim-rgb), 0.5)',
                }}
                title={`${x.label} ${x.value}`}
              />
            ),
          )
        )}
      </div>
      <div className="dash-split-legend">
        {p.parts.map((x) => (
          <span key={x.label}>
            <i
              className="dash-dot"
              style={{
                background:
                  x.tone === 'accent' ? 'rgba(var(--accent-rgb), 0.85)' : 'rgba(var(--text-dim-rgb), 0.5)',
              }}
            />
            {x.label} {x.value}
          </span>
        ))}
      </div>
    </div>
  )
}
