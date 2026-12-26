import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useKeptState } from './useKept'
import type { GitHubClient, GitHubError } from '../lib/api'
import { loadApkStore, type ApkStore } from '../lib/apkstore'
import { descText, pickDescItems } from '../lib/desc'
import { compactNumber } from '../lib/format'
import { isCommitEnter } from '../lib/ime'
import {
  HOT_FRESH,
  HOT_PAGE_SIZE,
  loadHotEntry,
  loadHotPref,
  peekHot,
  dropHotMore,
  peekHotMore,
  putHotMore,
  recallHotPref,
  rememberHotPref,
  saveHotEntry,
  saveHotPref,
  type HotPref,
} from '../lib/hotCache'
import {
  COMMON_LANGUAGES,
  RANGE_LABEL,
  TRENDING_RANGES,
  dailyStars,
  rankHot,
  trendingQuery,
  type TrendingRange,
} from '../lib/trending'
import {
  SEARCH_SORTS,
  emptySearchHint,
  hasKeyword,
  repoSearchQuery,
  type SearchSort,
} from '../lib/search'
import {
  REMOTE_TREND_SOURCES,
  TREND_SOURCES,
  fetchTrend,
  isRemoteTrendSource,
  loadTrendEntry,
  parseRepoStats,
  peekTrend,
  repoStatsQuery,
  saveTrendEntry,
  trendKey,
  trendPeriod,
  type RepoStat,
  type TrendItem,
  type TrendSourceId,
} from '../lib/trends'
import {
  GUEST_LOG_ID,
  clearSearchLog,
  loadSearchLog,
  peekSearchLog,
  rememberSearch,
} from '../lib/searchlog'
import { snapshotAge } from '../lib/snapshot'
import type { KV } from '../lib/storage'
import type { Repo } from '../lib/types'
import { Icon } from './icons'
import { useDescTranslation, type DescOptions } from './useDescTranslation'
import { useWatchSearch } from './useWatchSearch'
import { WatchSearchBtn } from './WatchSearchBtn'

interface Props {
  client: GitHubClient | null
  kv: KV | null
  tokenId: string | null
  descOpts: DescOptions
  onOpenRepo: (repo: Repo) => void
  /** 打开 APK 商店清单（内容收进全屏弹层，不占榜单的屏） */
  onOpenShop: () => void
  /** 打开全局搜索（代码 / Issue / PR / 用户 / 提交） */
  onOpenSearch?: () => void
  onToast: (msg: string) => void
  /**
   * 用系统浏览器打开外链。
   *
   * 第三方榜单必须能点回出处 —— 数据不是 GitHub 官方的，
   * 连「GitStock 是什么」都不给点，等于让用户对着一份来路不明的榜。
   */
  onOpenLink: (url: string) => void
  /**
   * 匿名浏览：没导入令牌也能看公开榜单，但 star 这类写操作要登录。
   * 匿名配额只有 10 次/分钟（搜索接口），所以连预取都要停掉。
   */
  readOnly?: boolean
  /**
   * 匿名客户端，只用于降级重试。
   *
   * 热门榜与公开搜索不需要任何权限，但当前账号的令牌可能读不了 search
   * （细粒度令牌没勾读权限、组织策略、或者令牌本身被吊销）——
   * 这时不该让整个榜单空白，拿匿名额度再要一次。
   */
  fallback?: GitHubClient | null
}

function relTime(iso: string | undefined): string {
  if (!iso) return ''
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return ''
  const days = Math.floor((Date.now() - t) / 86_400_000)
  if (days < 1) return '今天'
  if (days < 30) return `${days} 天前`
  if (days < 365) return `${Math.floor(days / 30)} 个月前`
  return `${Math.floor(days / 365)} 年前`
}

/**
 * GitHub search 只放行前 1000 条（page × per_page ≤ 1000），再往后直接 422。
 * 30 条一页，第 33 页正好用满 —— 到这里就收手，别去撞那个错。
 */
const SEARCH_FLOOR = 1000

/**
 * HelloGitHub 精选没有 star / fork / 语言。打开榜单时用 GitHub 补一次，
 * 缓存 30 分钟；榜单本身仍按原接口展示，不因为补数失败而消失。
 */
const HELLO_STATS_CACHE = new Map<string, { at: number; stat: RepoStat }>()
const HELLO_STATS_TTL = 30 * 60_000

/**
 * 追加下一页时按 id 去重。
 *
 * GitHub search 的排序在翻页之间可能抖动（两次请求之间榜单重算），
 * 同一个仓库有机会落在相邻两页里 —— 不去重的话列表会出现重复行。
 */
function mergeUnique(current: Repo[], more: Repo[]): Repo[] {
  const seen = new Set(current.map((r) => r.id))
  return [...current, ...more.filter((r) => !seen.has(r.id))]
}

/** 首屏骨架。有缓存时根本走不到这里，只有第一次点某个组合才看得到 */
function SkeletonRows({ count }: { count: number }) {
  return (
    <div className="rows" aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <div className="row hot-row" key={i}>
          <span className="skel skel-rank" />
          <div className="skel-main">
            <span className="skel skel-bar" style={{ width: `${34 + ((i * 13) % 38)}%` }} />
            <span className="skel skel-bar sm" style={{ width: `${58 + ((i * 7) % 34)}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 热门 / 仓库搜索。
 *
 * 榜单有四个来源，顶上一排分段控件切换：
 * - GitHub：空关键词时走 trending 查询（最近创建 + 日均涨星排序），
 *   能按语言筛、能一直往下翻；输入关键词后切到全区搜索，可按相关度 / 星数 / 更新时间排序。
 * - 原站 Trending：GitStock 存下来的 github.com/trending 快照，带这段时间的涨星数。
 * - 精选：HelloGitHub 的中文人工推荐。
 * 后两个是第三方数据（见 `lib/trends.ts`），界面上必须署名、能点回出处。
 * 「APK 商店」收在标题栏的入口按钮里：点开是全屏清单（komi-store 精选
 * 安卓应用目录），不占榜单的屏 —— 热门页的本职是看榜单。
 *
 * 两种模式都先吃缓存：热门按 (range, lang) 存快照，十分钟内连请求都不发；
 * 超过十分钟先把旧的贴上来再静默刷新，切组合时列表原地换掉，不用干等。
 * 第三方那两份按 (来源, 周期) 另存一份，新鲜度由来源自己的更新频率决定
 * （原站榜半小时、精选半天）。
 */
export function HotPage(p: Props) {
  /** 现场缓存的命名空间：按账号分开，换号不会看到上一个号搜了什么 */
  const viewKey = `hotview:${p.tokenId || 'guest'}`
  const firstPref = useMemo(
    () => (p.tokenId ? recallHotPref(p.tokenId) : null),
    // 只用于首屏初值，之后由「令牌变化」那个 effect 接管
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const firstRange = firstPref?.range ?? 'week'
  const firstLang = firstPref?.lang ?? null
  /** 上次看的来源；老偏好里没有这个字段，按 GitHub 处理 */
  const firstSource: TrendSourceId = isRemoteTrendSource(firstPref?.source)
    ? firstPref.source
    : 'github'
  const firstEntry = peekHot(p.tokenId, firstRange, firstLang)
  /** 来源是第三方时首屏直接用它的缓存，别先把 GitHub 榜单贴上去再换掉 */
  const firstTrend = firstSource === 'github' ? null : peekTrend(trendKey(firstSource, trendPeriod(firstRange)))

  const [range, setRange] = useState<TrendingRange>(firstRange)
  const [lang, setLang] = useState<string | null>(firstLang)
  const [source, setSource] = useState<TrendSourceId>(firstSource)
  /*
   * 搜索词与排序留在会话缓存里。
   *
   * 这一页是「点进仓库就卸载」的：详情弹层里点「仓库主页」会把整块页面从 DOM 摘掉，
   * 退回来时 useState 全没 —— 搜索框空了、结果换回榜单，看着像「返回到了主页」。
   * 只留这两个「我在看什么」的字段，结果本身不缓存：回来立刻按同一个词重搜，
   * 5 分钟内的响应还在 api 缓存里，用户几乎看不到转圈。
   */
  const [query, setQuery] = useKeptState(`${viewKey}:q`, '')
  /** 手表上搜索折叠进顶栏放大镜；手机上 CSS 不生效，输入框照常摆着 */
  const ws = useWatchSearch(query)
  /*
   * 输入法正在组词。
   *
   * 这一页是「边打边搜」：query 一变，400ms 后发一次搜索。中文输入法组词时
   * 每敲一个字母都会触发 onChange，`n` `ni` `nih` `niha` `nihao` 会排成一串
   * 待发的请求 —— 用户打的是一次「你好」，匿名搜索额度 10 次/分钟，打两个字就没了。
   * 组词期间只更新输入框、不发请求；`compositionend` 之后再补一次（composeTick）。
   */
  const composing = useRef(false)
  const [composeTick, setComposeTick] = useState(0)
  const [sort, setSort] = useKeptState<SearchSort>(`${viewKey}:sort`, 'best')
  /** 带着搜索词进来时别先把榜单贴上去闪一下，直接进搜索态 */
  const searching = hasKeyword(query)
  /** 当前来源是第三方（要联网另取数，不占 api.github.com 配额） */
  const third = source !== 'github'
  const meta = source === 'github' ? null : TREND_SOURCES[source]
  const initialRepos: Repo[] = searching
    ? []
    : source === 'github'
      ? (firstEntry?.repos ?? [])
      : (firstTrend?.items ?? []).map((it) => it.repo)
  const [repos, setRepos] = useState<Repo[]>(initialRepos)
  const [total, setTotal] = useState(initialRepos.length)
  /** 这份数据是什么时候拿到/确认的，副标题用它显示「3 分钟前更新」 */
  const [at, setAt] = useState<number | null>(
    searching ? null : source === 'github' ? (firstEntry?.at ?? null) : (firstTrend?.at ?? null),
  )
  /** 首屏还没有内容时的骨架 */
  const [loading, setLoading] = useState(
    searching || (source === 'github' ? firstEntry === null : firstTrend === null),
  )
  /**
   * 第三方榜单每条的附加信息（名次 / 涨星 / 星数是否可信）。
   * 按 full_name 索引：列表本身还是 Repo[]，翻页、去重、star 那套逻辑不用改。
   */
  const [extra, setExtra] = useState<Map<string, TrendItem>>(() => {
    const map = new Map<string, TrendItem>()
    for (const it of firstTrend?.items ?? []) map.set(it.repo.full_name, it)
    return map
  })
  /** loadMore 里要把新一页的附加信息并进旧的，回调里读不到最新 state */
  const extraRef = useRef(extra)
  extraRef.current = extra
  /** 已经有内容、正在后台换新 */
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 这次用的是匿名额度：当前账号的令牌读不了搜索，界面要说一声，不然用户以为号被盗了 */
  const [degraded, setDegraded] = useState(false)
  /**
   * 反过来的一种：榜单出来了，但用的是**账号令牌**那 5000 次，不是匿名那份。
   *
   * 为什么会有这一档：`request()` 的匿名优先只看 HTTP 状态，而搜索被限流时
   * GitHub 回的可能是一个体面的 200（total_count 为 0），真正的失败要等
   * `searchRepos` 解析 body 才爆出来 —— 那时候匿名那条路已经结束，上层只能
   * 带令牌重放（见下面 catch 里 `fb !== client` 那一支之外的兜底）。
   * 界面上什么都不说，用户只会看到「这个号读不了搜索，但榜单还在出」。
   */
  const [tokenBudget, setTokenBudget] = useState(false)
  /** 搜索结果不返回「我是否 star 过」，这里只记本次会话里的手动操作 */
  const [starred, setStarred] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  /** 连打关键词时只认最后一次请求的结果，避免旧响应把新结果盖掉 */
  const seq = useRef(0)
  const lastToken = useRef(p.tokenId)

  /** 当前已拉到第几页（搜索与热门都用 30 条一页的同一套） */
  const [page, setPage] = useState(1)
  /** 后面还有没有：满页就当作有，不够一页说明见底 */
  const [hasMore, setHasMore] = useState(false)
  const [moreLoading, setMoreLoading] = useState(false)
  const [moreError, setMoreError] = useState<string | null>(null)
  /** loadMore 需要当前列表做合并，事件回调里拿不到最新的 state */
  const reposRef = useRef(repos)
  reposRef.current = repos
  /** 最近搜过的词，按账号分开存 */
  const [log, setLog] = useState<string[]>(() => (p.tokenId ? peekSearchLog(p.tokenId) ?? [] : []))
  /** 搜索框聚焦且为空时展开历史；直接用焦点判断，不做额外的开合按钮 */
  const [logOpen, setLogOpen] = useState(false)

  /** APK 商店目录（komi-store 精选）。只决定入口显隐，内容在弹层里 */
  const [store, setStore] = useState<ApkStore | null>(null)
  const [storeDone, setStoreDone] = useState(false)

  useEffect(() => {
    let alive = true
    void loadApkStore(p.kv).then((s) => {
      if (!alive) return
      setStore(s)
      setStoreDone(true)
    })
    return () => {
      alive = false
    }
  }, [p.kv])

  const searchMode = searching
  const storeOk = storeDone && store !== null

  // 热门列表基本都是英文简介，逐行机翻后读起来快很多；只翻当前这一页可见的几十行
  // 加载更多之后新追加的那批也要翻，否则一半中文一半英文；批量接口一次 60 条
  // 第三方榜单给的本来就是中文（原站榜用 description_lang=zh 取译文，精选是中文原文），
  // 再送去机翻一遍既费配额又可能把中文译成怪话，所以那两份直接跳过。
  const descItems = useMemo(() => (third ? [] : pickDescItems(repos, 60)), [repos, third])
  const descZh = useDescTranslation(descItems, p.descOpts)

  /** 把一份第三方榜单落到列表上：Repo 给列表，TrendItem 给涨星/名次那些附加信息 */
  const applyTrend = useCallback((items: TrendItem[], stamp: number | null) => {
    const map = new Map<string, TrendItem>()
    for (const it of items) map.set(it.repo.full_name, it)
    setExtra(map)
    setRepos(items.map((it) => it.repo))
    setTotal(items.length)
    setAt(stamp)
  }, [])

  /**
   * 精选（HelloGitHub）不返回星数 / fork / 语言：列表加载后批量向 GitHub
   * 补一次。有令牌走 GraphQL（一页一次请求），没有令牌退回 REST 前 8 条；
   * 失败就保持原样，详情页打开时还会单独补该仓库。
   */
  const statsTried = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (source !== 'hellogithub' || searchMode || !p.client || repos.length === 0) return
    const need = repos
      .filter((r) => {
        const it = extra.get(r.full_name)
        return !!it && it.stars === null && !statsTried.current.has(r.full_name)
      })
      .slice(0, 30)
    if (need.length === 0) return
    for (const r of need) statsTried.current.add(r.full_name)

    let alive = true
    const applyStats = (map: Map<string, RepoStat>) => {
      if (!alive || map.size === 0) return
      setExtra((prev) => {
        const next = new Map(prev)
        for (const [full, st] of map) {
          const it = next.get(full)
          if (!it) continue
          next.set(full, {
            ...it,
            stars: st.stars,
            repo: {
              ...it.repo,
              stargazers_count: st.stars,
              forks_count: st.forks,
              language: st.language ?? it.repo.language,
            },
          })
        }
        return next
      })
      setRepos((prev) =>
        prev.map((r) => {
          const st = map.get(r.full_name)
          return st
            ? {
                ...r,
                stargazers_count: st.stars,
                forks_count: st.forks,
                language: st.language ?? r.language,
              }
            : r
        }),
      )
    }

    void (async () => {
      const cached = new Map<string, RepoStat>()
      const missing: Repo[] = []
      for (const r of need) {
        const hit = HELLO_STATS_CACHE.get(r.full_name)
        if (hit && Date.now() - hit.at < HELLO_STATS_TTL) cached.set(r.full_name, hit.stat)
        else missing.push(r)
      }
      if (cached.size > 0) applyStats(cached)
      if (missing.length === 0) return

      const fetched = new Map<string, RepoStat>()
      const put = (full: string, stat: RepoStat) => {
        fetched.set(full, stat)
        HELLO_STATS_CACHE.set(full, { at: Date.now(), stat })
      }
      let rest = missing
      const client = p.client
      if (!client) return
      const c = client
      if (client?.authToken && client.graphqlUrl) {
        try {
          const req = repoStatsQuery(missing)
          if (req) {
            const { data } = await client.graphql<Record<string, unknown>>(req.query)
            const parsed = parseRepoStats(data, req.aliases, req.fullNames)
            for (const [full, stat] of parsed) put(full, stat)
            rest = missing.filter((r) => !parsed.has(r.full_name))
          }
        } catch {
          // GraphQL 不可用时退回下面的 REST
        }
      }
      if (rest.length > 0) {
        const targets = rest.slice(0, 8)
        let idx = 0
        async function worker() {
          while (idx < targets.length) {
            const r = targets[idx]
            idx += 1
            const [owner, name] = r.full_name.split('/')
            if (!owner || !name) continue
            try {
              const { data } = await c.repo(owner, name)
              if (data) {
                put(r.full_name, {
                  stars: data.stargazers_count ?? 0,
                  forks: data.forks_count ?? 0,
                  language: data.language ?? null,
                })
              }
            } catch {
              // 单条失败不挡其它条目
            }
          }
        }
        await Promise.all([worker(), worker(), worker()])
      }
      if (alive && fetched.size > 0) applyStats(fetched)
    })()
    return () => {
      alive = false
    }
  }, [extra, p.client, repos, searchMode, source])

  /** 换组合时先把那一份缓存贴上来：点下去就换，不等网络 */
  const applyCached = useCallback(
    (nextRange: TrendingRange, nextLang: string | null) => {
      // 搜索模式下切语言要重新搜，不能把热门榜单贴到搜索结果里闪一下
      if (searchMode) {
        setRepos([])
        setTotal(0)
        setAt(null)
        setError(null)
        setLoading(true)
        setPage(1)
        setMoreError(null)
        return
      }
      /*
       * 第三方来源只按周期分档（精选根本没有周期，恒用 weekly 那格）：
       * 换周期等于换一份榜，直接贴那一格的缓存；没有就清空等请求，
       * 不能留着上一档的列表 —— 那会让「今日」下面显示着本周的榜。
       */
      if (third) {
        const key = trendKey(source, trendPeriod(nextRange))
        const hit = peekTrend(key)
        applyTrend(hit?.items ?? [], hit?.at ?? null)
        setLoading(hit === null)
        setPage(hit?.page ?? 1)
        setHasMore(meta?.paged === true && hit?.hasMore === true)
        setError(null)
        setMoreError(null)
        return
      }
      const entry = peekHot(p.tokenId, nextRange, nextLang)
      const more = peekHotMore(p.tokenId, nextRange, nextLang)
      const list = entry?.repos ?? []
      const list2 = more ? mergeUnique(list, more.repos) : list
      setRepos(list2)
      setTotal(list2.length)
      setAt(entry?.at ?? null)
      setError(null)
      setLoading(entry === null)
      /*
       * 分页必须跟着换：缓存里只有第一页，翻过的页在 more 里另存。
       * 不重置的话，上一个组合已经翻到底（hasMore=false），切过来就再也点不出
       * 「加载更多」—— 列表停在 30 条，用户以为榜单就这么点。
       */
      setPage(more?.page ?? 1)
      setHasMore(more ? more.hasMore : list.length === HOT_PAGE_SIZE)
      setMoreError(null)
    },
    [applyTrend, meta?.paged, p.tokenId, searchMode, source, third],
  )

  const persistPref = useCallback(
    (pref: HotPref) => {
      if (!p.tokenId) return
      rememberHotPref(p.tokenId, pref)
      void saveHotPref(p.kv, p.tokenId, pref)
    },
    [p.kv, p.tokenId],
  )

  const chooseRange = useCallback(
    (next: TrendingRange) => {
      if (next === range) return
      applyCached(next, lang)
      setRange(next)
      persistPref({ range: next, lang, source })
    },
    [applyCached, lang, persistPref, range, source],
  )

  const chooseLang = useCallback(
    (next: string | null) => {
      if (next === lang) return
      applyCached(range, next)
      setLang(next)
      persistPref({ range, lang: next, source })
    },
    [applyCached, lang, persistPref, range, source],
  )

  /**
   * 换榜单来源。
   *
   * 先把目标来源的缓存贴上来，切过去立刻有内容（没有就露骨架）；
   * GitHub 那边同样按当前周期/语言找它自己的快照。
   */
  const chooseSource = useCallback(
    (next: TrendSourceId) => {
      if (next === source) return
      setError(null)
      if (next === 'github') {
        applyCached(range, lang)
      } else {
        const hit = peekTrend(trendKey(next, trendPeriod(range)))
        applyTrend(hit?.items ?? [], hit?.at ?? null)
        setLoading(hit === null)
        setPage(hit?.page ?? 1)
        setHasMore(TREND_SOURCES[next].paged && hit?.hasMore === true)
        setMoreError(null)
      }
      setRefreshing(false)
      setSource(next)
      persistPref({ range, lang, source: next })
    },
    [applyCached, applyTrend, lang, persistPref, range, source],
  )

  /**
   * 冷启动 / 换账号：把设备上存的筛选条件与榜单贴回来。
   * 内存里没有对应快照时才需要读设备存储（换页签回来是同步命中的）。
   */
  useEffect(() => {
    const id = p.tokenId
    const changed = lastToken.current !== id
    lastToken.current = id

    if (!id) {
      setRepos([])
      setTotal(0)
      setAt(null)
      setStarred(new Set())
      setLog([])
      setHasMore(false)
      setPage(1)
      setDegraded(false)
      return
    }
    if (changed) {
      /**
       * 换账号要清的不只是列表。
       *
       * `starred` 是「本次会话里我点过星的仓库」，它属于上一个账号 ——
       * 不清掉的话，A 点过的仓库在 B 的页面里仍然显示实心星，
       * 点一下反而会取消 A 的 star 状态（至少用户是这么理解的）。
       * 搜索词与排序也一并复位：它们是这个账号的浏览现场，不是全局偏好。
       */
      setRepos([])
      setTotal(0)
      setAt(null)
      setStarred(new Set())
      setBusy(null)
      setQuery('')
      setError(null)
      setHasMore(false)
      setPage(1)
      setMoreError(null)
      setDegraded(false)
      setLog(peekSearchLog(id) ?? [])
      seq.current += 1
    }

    let alive = true
    void (async () => {
      const saved = await loadSearchLog(p.kv, id)
      if (alive && saved.length > 0) setLog(saved)
      const pref = recallHotPref(id) ?? (await loadHotPref(p.kv, id))
      if (!alive) return
      /*
       * 新账号还没存过筛选条件时不能直接 return：range / lang 还停在上一个账号
       * 选的值，B 一进来就看到 A 选的「本月 · Rust」。这里显式回到默认，
       * 和首屏 firstPref 为空时的初值保持一致。
       */
      if (!pref) {
        if (changed) {
          setRange('week')
          setLang(null)
          setSource('github')
        }
        return
      }
      setRange(pref.range)
      setLang(pref.lang)
      /*
       * 来源也要跟着账号走。
       *
       * 第三方那两份是公开数据，本来不介意换号，但「我在看哪一榜」属于浏览现场：
       * A 在 HelloGitHub 上，切到 B 却变成 GitHub 榜，看着像自己点错了。
       */
      const nextSource: TrendSourceId = isRemoteTrendSource(pref.source) ? pref.source : 'github'
      setSource(nextSource)
      if (nextSource !== 'github') {
        /*
         * 第三方的缓存不按账号分，直接贴；没有再交给下面的加载流程。
         *
         * 读设备存储要跨过一次异步，期間 dispatcher 那个 effect 可能已经开了一轮网络请求：
         * 那份更新，落地后会把 seq 推走 —— 这里比一下 seq，别拿旧快照盖掉刚回来的新榜。
         */
        const mine = seq.current
        const hit = await loadTrendEntry(
          p.kv,
          trendKey(nextSource, trendPeriod(pref.range)),
          TREND_SOURCES[nextSource].maxAge,
        )
        if (!alive || seq.current !== mine) return
        if (hit) {
          applyTrend(hit.items, hit.at)
          setPage(hit.page)
          setHasMore(TREND_SOURCES[nextSource].paged && hit.hasMore)
          setLoading(false)
        }
        return
      }
      const entry = await loadHotEntry(p.kv, id, pref.range, pref.lang)
      if (!alive) return
      if (entry) {
        setRepos(entry.repos)
        setTotal(entry.repos.length)
        setAt(entry.at)
        setLoading(false)
      }
    })()
    return () => {
      alive = false
    }
    // applyTrend 是稳定引用；带上它只为满足 lint，不参与重跑
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.kv, p.tokenId])

  const load = useCallback(
    async (opts: { fresh?: boolean } = {}) => {
      const client = p.client
      if (!client) {
        setRepos([])
        setTotal(0)
        return
      }
      const mine = seq.current + 1
      seq.current = mine
      setError(null)

      const cached = searchMode ? null : peekHot(p.tokenId, range, lang)
      const fresh = opts.fresh === true
      // 刷新等于重来：上一轮翻出来的页属于旧榜单，不能挂到新榜后面
      if (fresh && !searchMode) dropHotMore(p.tokenId, range, lang)
      if (cached && !fresh) {
        // 先把本地那份贴上来，列表立刻有内容；这一组之前翻过的页一并接上
        const more = searchMode ? null : peekHotMore(p.tokenId, range, lang)
        const list = more ? mergeUnique(cached.repos, more.repos) : cached.repos
        setRepos(list)
        setTotal(list.length)
        setAt(cached.at)
        setLoading(false)
        // 缓存里只有第一页，后面还有没有得等真请求回来才知道，先按满页猜
        setPage(more?.page ?? 1)
        setHasMore(more ? more.hasMore : cached.repos.length === HOT_PAGE_SIZE)
        setMoreError(null)
        // 足够新就到此为止：热门榜十分钟内不会变出第二副样子，省一次往返与配额
        if (Date.now() - cached.at < HOT_FRESH) {
          setRefreshing(false)
          return
        }
      }

      if (cached && cached.repos.length > 0) setRefreshing(true)
      else setLoading(true)

      /** 一次完整取数。抽成函数是为了「令牌读不了搜索」时换个 client 原样重放 */
      const ask = async (c: GitHubClient) => {
        if (!searchMode) {
          const { data } = await c.searchRepos(trendingQuery(range, lang), {
            perPage: HOT_PAGE_SIZE,
            fresh,
          })
          if (seq.current !== mine) return
          const ranked = rankHot(data)
          // 这一组之前翻过的页接在首页后面，切页签回来不会退回 30 条
          const more = peekHotMore(p.tokenId, range, lang)
          const merged = more ? mergeUnique(ranked, more.repos) : ranked
          setRepos(merged)
          setTotal(merged.length)
          setAt(Date.now())
          setPage(more?.page ?? 1)
          setHasMore(more ? more.hasMore : data.length === HOT_PAGE_SIZE)
          setMoreError(null)
          // 快照只存第一页：追加的那部分是浏览现场，不写设备存储
          if (p.tokenId) void saveHotEntry(p.kv, p.tokenId, range, lang, ranked)
        } else {
          const q = repoSearchQuery(query, { language: lang })
          const { data, total: count } = await c.searchRepos(q, {
            sort,
            perPage: HOT_PAGE_SIZE,
            page: 1,
            fresh,
          })
          if (seq.current !== mine) return
          setRepos(data)
          setTotal(count)
          setPage(1)
          // 满页、没到 total_count、也没到 search 的 1000 条硬上限，才认为后面还有
          setHasMore(data.length === HOT_PAGE_SIZE && data.length < count && count > HOT_PAGE_SIZE)
          setMoreError(null)
        }
      }

      try {
        await ask(client)
        // 正常拿到数据：之前若降级过（换回能用的账号、或令牌恢复了）就把提示撤掉
        setDegraded(false)
        setTokenBudget(false)
      } catch (err) {
        if (seq.current !== mine) return
        const status = (err as GitHubError).status
        const fb = p.fallback
        /*
         * 热门榜与公开搜索不需要权限，麻烦的是「某个账号的令牌读不了搜索」：
         * 细粒度令牌没勾读权限、组织策略、令牌被吊销，GitHub 在这几种情况下
         * 未必给 401，422「Validation Failed」也会冒出来。别的账号都好使、
         * 切过来一片空白，就是这么来的。榜单是公开数据，拿匿名额度再要一次
         * 比让用户看着空页面强。
         *
         * 判定只看两件事：有没有另一个客户端可换、以及状态码是不是「换个人就能好」。
         * 401 不在里面 —— 它说的是令牌本身不能用了（吊销 / 填错），拿匿名顶上去
         * 会让用户带着一颗坏令牌继续用，界面还显示正常。这种情况报错，让人去修。
         *
         * 注意 `request()` 是匿名优先：它自己已经先拿匿名发过一次，只有 401/403/404
         * 才会换令牌重发。所以走到这里、且状态是 429 时，意味着**两次匿名都栽在
         * 限流上**（一个匿名客户端就意味着同一个匿名额度）。这时再拿 fb 问一遍
         * 大概率还是 429 —— 但限流是瞬时的，隔一次往返就可能通，而榜单空着对
         * 用户毫无价值，所以仍然值得再试一次。
         */
        if (fb && fb !== client && status !== 401) {
          /*
           * 再试之前得先报错。`err` 是拿 `client` 发的那次留下的，而 `ask(fb)` 是
           * `client` 之外的另一份取数 —— 它成功时不会替 `client` 把错误清掉，
           * 失败时新抛的消息也会和旧的那条糊在一起。先挂上「正在按匿名重试」，
           * 两次都栽了再换成最终说法，界面才只有一个声音。
           */
          setError('榜单正在按匿名额度重试…')
          try {
            await ask(fb)
            if (seq.current !== mine) return
            /*
             * 说明要跟上实际走的那条路：匿名这次拿到了，就说「这份榜单走的是匿名
             * 额度」。前面那次失败只代表「没拿到」，不代表现在花的是令牌的次数 ——
             * 说反了会让用户以为自己的 5000 次正在被烧（tokenBudget 那条提示）。
             */
            setError(null)
            setDegraded(true)
            setTokenBudget(false)
          } catch (err2) {
            if (seq.current !== mine) return
            /*
             * 匿名也没要到：这才是「两份额度都到头了」。
             * err2.message 是 GitHub 原文（往往就是 rate limit 那句话），单独摆出来
             * 很吓人也不说下一步，所以后面补一句人话：该等，不该去动令牌。
             */
            setError(`榜单这会儿取不到：${(err2 as Error).message}。等一分钟再下拉刷新就行，令牌本身没坏。`)
          }
        } else {
          setError((err as Error).message)
        }
      } finally {
        if (seq.current === mine) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [p.client, p.kv, p.tokenId, range, lang, query, sort, searchMode],
  )

  /**
   * 第三方榜单的取数。和上面 `load` 是两条路：
   * 那边是 api.github.com + 令牌 + 匿名降级，这边是一个公开 HTTP 接口，
   * 混在一个函数里会让「令牌读不了 search 就拿匿名额度再试」那段逻辑长出四个分支，
   * 所以直接分开写，各自干净。
   *
   * 先贴缓存再静默刷新：切周期、切来源都要立刻有东西看，不能干等一次往返。
   * 拿不到时保留旧数据 —— 副标题的「N 小时前更新」已经说明了它有多旧，
   * 比清空成一片白好；只有从来没拿到过才露空态。
   */
  const loadThird = useCallback(
    async (opts: { fresh?: boolean } = {}) => {
      if (source === 'github') return
      const src = source
      const info = TREND_SOURCES[src]
      const key = trendKey(src, trendPeriod(range))
      const mine = seq.current + 1
      seq.current = mine
      setError(null)

      const cached = peekTrend(key)
      const fresh = opts.fresh === true
      if (cached && !fresh) {
        applyTrend(cached.items, cached.at)
        setPage(cached.page)
        setHasMore(info.paged && cached.hasMore)
        setMoreError(null)
        setLoading(false)
        // 够新就到此为止：原站榜半小时、精选半天，追得更紧只是白耗流量
        if (Date.now() - cached.at < info.fresh) {
          setRefreshing(false)
          return
        }
        setRefreshing(true)
      } else {
        setLoading(true)
        setRefreshing(false)
      }

      try {
        const res = await fetchTrend(src, { period: trendPeriod(range), page: 1 })
        if (seq.current !== mine) return
        const stamp = Date.now()
        applyTrend(res.items, stamp)
        setPage(1)
        const more = info.paged && res.hasMore
        setHasMore(more)
        setMoreError(null)
        void saveTrendEntry(p.kv, key, { at: stamp, items: res.items, page: 1, hasMore: more })
      } catch (err) {
        if (seq.current !== mine) return
        setError((err as Error).message)
        if (!cached) applyTrend([], null)
      } finally {
        if (seq.current === mine) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [applyTrend, p.kv, range, source],
  )

  /**
   * 追加下一页。热门与搜索都按 30 条一页翻。
   *
   * 第二页之后的条目不在整表里重排：已看过的位置每点一次就跳一次，
   * 比「跨页的日均涨星略不单调」更难受。每页内部仍按日均涨星排。
   */
  const loadMore = useCallback(async () => {
    const client = p.client
    if (moreLoading || !hasMore) return
    const mine = seq.current
    const next = page + 1
    setMoreLoading(true)
    setMoreError(null)
    try {
      // 第三方只有 HelloGitHub 会翻页；原站榜一次给全，`hasMore` 恒 false 走不到这里
      if (source !== 'github') {
        const res = await fetchTrend(source, { period: trendPeriod(range), page: next })
        if (seq.current !== mine) return
        const merged = [...reposRef.current]
        const seen = new Set(merged.map((r) => r.id))
        const addExtra = new Map(extraRef.current)
        for (const it of res.items) {
          if (seen.has(it.repo.id)) continue
          seen.add(it.repo.id)
          merged.push(it.repo)
          addExtra.set(it.repo.full_name, { ...it, rank: merged.length })
        }
        setRepos(merged)
        setTotal(merged.length)
        setExtra(addExtra)
        setHasMore(res.hasMore)
        setPage(next)
        /*
         * 翻出来的页只留在内存：榜单快照存第一页就够，
         * 后面几页是「刚才翻到哪」的浏览现场，冷启动就该回第一页。
         */
        return
      }
      if (!client) return
      if (!searchMode) {
        const { data } = await client.searchRepos(trendingQuery(range, lang), {
          perPage: HOT_PAGE_SIZE,
          page: next,
        })
        if (seq.current !== mine) return
        const nextHasMore = data.length === HOT_PAGE_SIZE && next * HOT_PAGE_SIZE < SEARCH_FLOOR
        const merged = mergeUnique(reposRef.current, rankHot(data))
        setRepos(merged)
        setHasMore(nextHasMore)
        // 把「第 2 页起」的现场存进内存：切页签回来、或切走再切回这一组时贴回原位
        putHotMore(p.tokenId, range, lang, {
          repos: merged.slice(HOT_PAGE_SIZE),
          hasMore: nextHasMore,
          page: next,
        })
      } else {
        const { data, total: count } = await client.searchRepos(
          repoSearchQuery(query, { language: lang }),
          { sort, perPage: HOT_PAGE_SIZE, page: next },
        )
        if (seq.current !== mine) return
        setRepos((prev) => mergeUnique(prev, data))
        setTotal(count)
        setHasMore(
          data.length === HOT_PAGE_SIZE &&
            data.length < count &&
            next * HOT_PAGE_SIZE < SEARCH_FLOOR,
        )
      }
      setPage(next)
    } catch (err) {
      if (seq.current !== mine) return
      setMoreError((err as Error).message)
    } finally {
      // 无条件复位：中途换号 / 换词时 seq 已经变了，但按钮不能一直转
      setMoreLoading(false)
    }
  }, [extraRef, moreLoading, hasMore, page, source, range, searchMode, p.client, p.tokenId, lang, query, sort])

  /**
   * 记一条搜索记录。只在「按键回车」和「从结果里点开仓库」时调用 ——
   * 边打边搜会把 l / lo / loc 全记一遍，八条记录瞬间被同一个词的前缀占满。
   */
  const recordQuery = useCallback(
    async (kw: string) => {
      if (!hasKeyword(kw)) return
      const next = await rememberSearch(p.kv, p.tokenId ?? GUEST_LOG_ID, kw)
      setLog(next)
    },
    [p.kv, p.tokenId],
  )

  const applyLog = useCallback(
    (kw: string) => {
      setLogOpen(false)
      setQuery(kw)
      void recordQuery(kw)
    },
    [recordQuery],
  )

  // 搜索框边打边搜，别的条件变化立即重查
  useEffect(() => {
    // 组词中先不打网络：等 compositionend 把 composeTick 加一再补这一次
    if (composing.current) return
    const delay = searchMode ? 400 : 0
    const timer = window.setTimeout(() => {
      if (third) void loadThird()
      else void load()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [load, loadThird, searchMode, third, composeTick])

  /**
   * 一开口搜仓库，来源必须回到 GitHub。
   *
   * 另外两份榜不支持关键词，留在那儿只会看到一张空列表 ——
   * 用户明明打了字却什么都没变，会以为搜索坏了。
   */
  useEffect(() => {
    if (searching && source !== 'github') setSource('github')
  }, [searching, source])

  /**
   * 空闲时把另外两个时间段也拉一遍。
   *
   * 用户点「今日」时如果从来没缓存，就得干等一次往返；提前预取，那次点击基本都能命中。
   * 只在热门模式、且当前组合已经出数据之后做，免得跟首屏请求抢配额。
   */
  useEffect(() => {
    const client = p.client
    const tokenId = p.tokenId
    // 第三方来源不烧 api.github.com 的配额，也就没有「预取另外两档」这回事：
    // 原站榜一次只有十几条，点过去现取也就一两百毫秒，预取反而把三份都拉一遍
    if (!client || !tokenId || p.readOnly || searchMode || third) return
    /*
     * 搜索接口的额度便宜归便宜，但预取是「用户没要的数据」：
     * 匿名额度只有 10 次/分钟，三档一预取就去掉三成。只在这份榜单真的
     * 用的是令牌那份额度时才预取 —— 匿名时省下来留给用户自己点。
     */
    if (client.quota.token === null) return

    const timer = window.setTimeout(() => {
      for (const r of TRENDING_RANGES) {
        if (r === range) continue
        const known = peekHot(tokenId, r, lang)
        if (known && Date.now() - known.at < HOT_FRESH) continue
        void client
          .searchRepos(trendingQuery(r, lang), { perPage: HOT_PAGE_SIZE })
          .then(({ data }) => saveHotEntry(p.kv, tokenId, r, lang, rankHot(data)))
          .catch(() => {
            /* 预取失败无所谓，点过去时照常请求 */
          })
      }
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [p.client, p.kv, p.tokenId, p.readOnly, range, lang, searchMode, third])

  async function toggleStar(repo: Repo) {
    if (p.readOnly) {
      p.onToast('导入令牌后才能 star')
      return
    }
    if (!p.client || busy) return
    const next = !starred.has(repo.full_name)
    setBusy(repo.full_name)
    try {
      await p.client.setStarred(repo.owner, repo.name, next)
      setStarred((prev) => {
        const s = new Set(prev)
        if (next) s.add(repo.full_name)
        else s.delete(repo.full_name)
        return s
      })
      p.onToast(next ? `已 star ${repo.name}` : `已取消 star ${repo.name}`)
    } catch (err) {
      p.onToast((err as Error).message)
    } finally {
      setBusy(null)
    }
  }

  const subtitle = searchMode
    ? loading
      ? '正在搜索…'
      : `找到 ${total} 个仓库${total > repos.length ? ` · 已加载 ${repos.length} 个` : ''}`
    : refreshing
      ? '正在更新…'
      : third && meta
        ? at
          ? `${repos.length} 个 · ${snapshotAge(at)}更新 · ${meta.name}`
          : meta.note
        : at
          ? `${repos.length} 个 · ${snapshotAge(at)}更新`
          : '最近创建 · 按日均涨星排序'

  return (
    <>
      <div className="topbar">
        <div style={{ minWidth: 0 }}>
          <div className="page-title">{searchMode ? '搜索' : '热门'}</div>
          <div className="page-sub ellipsis">{subtitle}</div>
        </div>
        <div className="spacer" />
        <WatchSearchBtn onClick={ws.show} />
        {p.onOpenSearch && (
          <button
            className="icon-btn"
            onClick={p.onOpenSearch}
            aria-label="全局搜索：代码、Issue、PR、用户"
            title="全局搜索：代码、Issue、PR、用户"
          >
            <Icon name="search" size={17} />
          </button>
        )}
        {storeOk && (
          <button className="icon-btn" onClick={p.onOpenShop} aria-label="APK 商店">
            <Icon name="package" size={17} />
          </button>
        )}
        <button
          className="icon-btn"
          onClick={() => void (third ? loadThird({ fresh: true }) : load({ fresh: true }))}
          aria-label="刷新"
        >
          <Icon name="refresh" size={17} />
        </button>
      </div>

      <div className={`search${ws.open ? '' : ' ws-folded'}`}>
        <Icon name="search" size={14} />
        <input
          ref={ws.inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setLogOpen(true)}
          onBlur={() => {
            setLogOpen(false)
            // 没输入内容就收起搜索行，把那一行还给榜单
            ws.foldIfEmpty()
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
            // 组词结束：query 已经是最终词，补发这一次（effect 靠它重跑）
            setComposeTick((n) => n + 1)
          }}
          onKeyDown={(e) => {
            if (isCommitEnter(e)) {
              // 收起键盘与历史面板；结果由下面那个防抖 effect 出，不重复发请求
              e.currentTarget.blur()
              void recordQuery(query)
            }
          }}
          placeholder="搜索 GitHub 仓库，支持 topic: / user: 等限定符"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
        />
        {query && (
          <button onClick={() => setQuery('')} aria-label="清空" style={{ color: 'inherit' }}>
            <Icon name="close" size={13} />
          </button>
        )}
      </div>

      {logOpen && !query && log.length > 0 && (
        <div className="search-log">
          <div className="search-log-head">
            <span>最近搜索</span>
            <button
              className="linkbtn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                void clearSearchLog(p.kv, p.tokenId ?? GUEST_LOG_ID)
                setLog([])
                setLogOpen(false)
              }}
            >
              清空
            </button>
          </div>
          <div className="chips" style={{ padding: '2px 16px 0' }}>
            {log.map((kw) => (
              // preventDefault 防住「按下就失焦、面板先没了、click 落空」这条老路
              <button
                key={kw}
                className="chip"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyLog(kw)}
              >
                {kw}
              </button>
            ))}
          </div>
        </div>
      )}

      {/*
        来源 / 周期 / 语言三组筛选包在同一个容器里：
        手机上照旧竖着排三行；手表上由 CSS 合成一条横向滚动的带子
        （227×320 里三行占掉约 80px、连顶栏 117px，榜单只剩一行 —— 见 theme.css 的 .hot-filterbar）。
      */}
      <div className="hot-filterbar">
        {searchMode ? (
          <div className="seg" style={{ margin: '10px 16px 0' }}>
            {SEARCH_SORTS.map((s) => (
              <button key={s.key} className={sort === s.key ? 'on' : ''} onClick={() => setSort(s.key)}>
                {s.label}
              </button>
            ))}
          </div>
        ) : (
          <>
            {/*
             * 来源放在最上面：它是「这是哪一份榜」的开关，
             * 比周期和语言都靠前 —— 后两个只在 GitHub 那份榜里才有意义。
             */}
            <div className="seg" style={{ margin: '10px 16px 0' }}>
              <button
                className={source === 'github' ? 'on' : ''}
                onClick={() => chooseSource('github')}
              >
                GitHub
              </button>
              {REMOTE_TREND_SOURCES.map((id) => (
                <button
                  key={id}
                  className={source === id ? 'on' : ''}
                  onClick={() => chooseSource(id)}
                >
                  {TREND_SOURCES[id].label}
                </button>
              ))}
            </div>
            {/* 精选是月刊，没有「今日/本周」之分；原站榜跟着这三档走 */}
            {(!third || meta?.period === true) && (
              <div className="seg" style={{ margin: '8px 16px 0' }}>
                {TRENDING_RANGES.map((r) => (
                  <button key={r} className={range === r ? 'on' : ''} onClick={() => chooseRange(r)}>
                    {RANGE_LABEL[r]}
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* 语言筛选只有 GitHub 那份榜支持：原站榜只提供全语言，精选按编辑口味排 */}
        {!third && (
          <div className="chips" style={{ paddingTop: 11 }}>
            <button className={`chip${lang === null ? ' on' : ''}`} onClick={() => chooseLang(null)}>
              全部语言
            </button>
            {COMMON_LANGUAGES.map((l) => (
              <button
                key={l}
                className={`chip${lang === l ? ' on' : ''}`}
                onClick={() => chooseLang(lang === l ? null : l)}
              >
                {l}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 第三方来源没有语言那排 chips，顶部要自己补一点留白，不然第一行贴着开关 */}
      <div className="page" style={{ marginTop: third ? 12 : 0 }}>
        {refreshing && <div className="refresh-bar" />}

        {p.readOnly && (
          <div className="page-sub guest-tip" style={{ padding: '2px 16px 6px' }}>
            游客模式 · 只读公开榜单，导入令牌后可 star
          </div>
        )}

        {degraded && !error && !third && (
          <div className="page-sub" style={{ padding: '8px 16px 0' }}>
            当前账号的令牌读不了搜索，这份榜单走的是匿名额度（不影响浏览）。
          </div>
        )}

        {tokenBudget && !degraded && !error && !third && (
          <div className="page-sub" style={{ padding: '8px 16px 0' }}>
            匿名额度这会儿用完了，这份榜单花的是你账号令牌的次数（剩下的次数可以在「我的」里看）。
          </div>
        )}

        {error && (
          <div className="warnbox" style={{ margin: '12px 16px 0' }}>
            <Icon name="warn" size={14} />
            <span>{error}</span>
          </div>
        )}

        {loading && repos.length === 0 && (
        <>
          <SkeletonRows count={10} />
          <div className="hot-loading-tip">
            {third ? '正在取这一榜…' : `正在拉取 ${HOT_PAGE_SIZE} 个仓库…`}
          </div>
        </>
      )}

        {!loading && !error && repos.length === 0 && (
          <div className="empty">
            <b>
              {searchMode ? '没有找到仓库' : third ? '这一榜暂时没有内容' : '这个范围内没有结果'}
            </b>
            {searchMode
              ? emptySearchHint(query, lang)
              : third && meta
                ? meta.note
                : '换个时间范围或语言试试。筛选条件是最近创建且 star 不少于 10。'}
          </div>
        )}

        {repos.length > 0 && (
          <div className="rows">
            {repos.map((r, i) => {
              const on = starred.has(r.full_name)
              const perDay = third ? 0 : Math.round(dailyStars(r))
              const it = third ? extra.get(r.full_name) : undefined
              // 第三方榜单不一定给星数（HelloGitHub 就没有），null 表示「不知道」，
              // 这时候宁可不显示，也不能写成 ★ 0
              const stars = it ? it.stars : r.stargazers_count
              const zh = descText(descZh, r.full_name)
              return (
                <div className="row hot-row" key={r.id}>
                  {searchMode ? (
                    <span className="row-ic">
                      <Icon name="repo" size={15} />
                    </span>
                  ) : (
                    <span className={`hot-rank${i < 3 ? ' top' : ''}`}>
                      {it ? it.rank : i + 1}
                    </span>
                  )}
                  <button
                    className="row-hit"
                    onClick={() => {
                      p.onOpenRepo(r)
                      // 点开了说明这次搜到了想要的东西，值得记
                      if (searchMode) void recordQuery(query)
                    }}
                  >
                    <span className="row-l1">
                      <span className="row-owner">{r.owner}/</span>
                      <span className="row-name">{r.name}</span>
                    </span>
                    {(zh ?? r.description) && (
                      <span className={`row-desc${zh ? ' with-mark' : ''}`}>
                        <span className="desc-text">{zh ?? r.description}</span>
                        {zh && <span className="tr-mark">译</span>}
                      </span>
                    )}
                    <span className="row-meta">
                      {r.language && <span>{r.language}</span>}
                      {stars !== null && <span>★ {stars}</span>}
                      {r.forks_count > 0 && <span>Fork {compactNumber(r.forks_count)}</span>}
                      {third ? (
                        <>
                          {it?.delta && <span className="hot-rate">{it.delta}</span>}
                          {it?.meta && <span>{it.meta}</span>}
                        </>
                      ) : searchMode ? (
                        <span>{relTime(r.pushed_at)}更新</span>
                      ) : (
                        <>
                          <span className="hot-rate">+{perDay}/天</span>
                          {r.created_at && <span>{relTime(r.created_at)}创建</span>}
                        </>
                      )}
                    </span>
                  </button>
                  <button
                    className="icon-btn star-on"
                    aria-label={`${on ? '取消 star' : 'star'} ${r.full_name}`}
                    disabled={busy === r.full_name}
                    style={p.readOnly ? { display: 'none' } : on ? undefined : { color: 'var(--text-dim)' }}
                    onClick={() => void toggleStar(r)}
                  >
                    {busy === r.full_name ? (
                      <span className="spin" style={{ width: 13, height: 13 }} />
                    ) : (
                      <Icon name="star" size={15} style={on ? { fill: 'currentColor' } : undefined} />
                    )}
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {repos.length > 0 && hasMore && (
          /*
           * 左右 16px 留白放在外面的容器上，不能写进按钮的 margin。
           * `.btn.block` 是 width: 100%，百分比算的是父级 content 宽；
           * 再叠 16px 左右 margin 就比父级宽 32px —— 按钮右边被裁一截，
           * `.page` 也会因此能左右拖（v1.3.5 修的）。
           */
          <div style={{ padding: '4px 16px 0' }}>
            <button className="btn ghost block" onClick={() => void loadMore()} disabled={moreLoading}>
              {moreLoading
                ? '加载中…'
                : moreError
                  ? '加载失败，点此重试'
                  : `加载更多（已有 ${repos.length} 个）`}
            </button>
          </div>
        )}
        {repos.length > 0 && !hasMore && repos.length > HOT_PAGE_SIZE && (
          <div className="hint" style={{ textAlign: 'center', margin: '12px 0 0' }}>
            {searchMode ? `已是全部 ${repos.length} 个` : `已经到底，共 ${repos.length} 个`}
          </div>
        )}

        {/*
         * 署名。这两份数据都不是 GitHub 官方的，不写清楚来源、
         * 不给个能点过去的地址，用户有理由把它当成官方榜单 ——
         * 一旦哪天榜单算错，第一个被骂的是这个 App。
         */}
        {third && meta && repos.length > 0 && (
          <div className="hint trend-credit">
            数据来自{' '}
            <button className="linkbtn" onClick={() => p.onOpenLink(meta.home)}>
              {meta.provider}
            </button>
            （{meta.providerHost}）· 非 GitHub 官方榜单
          </div>
        )}

        <div style={{ height: 16 }} />
      </div>
    </>
  )
}
