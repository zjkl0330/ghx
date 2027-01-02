/**
 * 第三方热门仓库榜单。
 *
 * GitHub 自己没有 trending API，热门页原来的做法是拿 search 近似（见 `trending.ts`）：
 * `created:>=… stars:>=10` 再按日均涨星重排。近似能翻页、能按语言筛，
 * 但它回答的是「最近新冒头的小仓库」，跟原站那份「过去 24 小时 / 一周 / 一月涨得最多」
 * 不是一回事 —— 大仓库涨的星天天比新仓库多，却永远进不了那张表。
 *
 * 这里接两家第三方，补的正是这个缺口：
 *
 * · **GitStock**（gitstock.org）每小时抓一次 `github.com/trending` 存成快照，
 *   带当日 / 本周 / 本月涨星数，还能把简介翻成中文（`description_lang=zh`）。
 *   它回 `ACAO: *`，网页端与原生端都能直连 —— 目前唯一现成的「真·原站榜」。
 * · **HelloGitHub**（api.hellogithub.com）是中文社区的人工精选，
 *   给的是编辑口味而不是星数排名，正好补上「按涨星排」里看不见的那一类。
 *
 * 两条底线：
 * ① 数据不是 GitHub 官方的，界面上必须署名、能点回出处，不能让用户以为是官方榜；
 * ② 拿不到就说拿不到 —— 不用本地数据或旧缓存假装成一份新榜单。
 */

import { compactNumber } from './format'
import { nativeHttpPlugin } from './platform/http'
import type { KV } from './storage'
import type { TrendingRange } from './trending'
import type { Repo } from './types'
import { isNativeShell } from './shell'

/** 榜单来源。'github' 是热门页原有的 search 近似，走 App 自己的链路，不在这里取数 */
export type TrendSourceId = 'github' | 'trending' | 'hellogithub'

/** 第三方来源（需要联网取数的那些） */
export type RemoteTrendSource = Exclude<TrendSourceId, 'github'>

export interface TrendSourceMeta {
  id: RemoteTrendSource
  /** 分段控件上的短标签：手机上三段平分，超过四个字就开始挤 */
  label: string
  /** 署名用的全名 */
  name: string
  /** 提供数据的站点名，署名行里点得开 */
  provider: string
  /** 提供方的域名，署名行里直接摆出来 —— 光有个名字，用户不知道是谁 */
  providerHost: string
  /** 一句话说清「这份榜是什么」，副标题与空态共用 */
  note: string
  /** 出处，界面上点得开 */
  home: string
  /** 这个时长内直接复用，连请求都不发 */
  fresh: number
  /** 超过这个时长就不再展示：榜单的时效性比什么都重要 */
  maxAge: number
  /** 是否跟随热门页的 今日 / 本周 / 本月 */
  period: boolean
  /** 是否支持「加载更多」 */
  paged: boolean
  /**
   * 只能走原生通道：HelloGitHub 的接口只对自己的站点回 `ACAO`，
   * WebView 里 fetch 必被跨域拦掉。原生端用 CapacitorHttp 才读得到。
   */
  nativeOnly: boolean
}

export const TREND_SOURCES: Record<RemoteTrendSource, TrendSourceMeta> = {
  trending: {
    id: 'trending',
    label: 'Trending',
    name: 'GitHub 原站 Trending',
    provider: 'GitStock',
    providerHost: 'gitstock.org',
    note: '每小时抓一次 github.com/trending 的存档，带当日涨星数',
    home: 'https://gitstock.org',
    // 上游每小时抓一次、每天留最后一份；半小时内刷新没有意义
    fresh: 30 * 60_000,
    maxAge: 3 * 24 * 60 * 60_000,
    period: true,
    paged: false,
    nativeOnly: false,
  },
  hellogithub: {
    id: 'hellogithub',
    label: '精选',
    name: 'HelloGitHub 中文精选',
    provider: 'HelloGitHub',
    providerHost: 'hellogithub.com',
    note: '中文社区每月人工推荐，看重「值得读」而不是星数',
    home: 'https://hellogithub.com',
    // 月刊，一天刷一次都算勤快
    fresh: 12 * 60 * 60_000,
    maxAge: 14 * 24 * 60 * 60_000,
    period: false,
    paged: true,
    nativeOnly: true,
  },
}

export const REMOTE_TREND_SOURCES: RemoteTrendSource[] = ['trending', 'hellogithub']

export function isRemoteTrendSource(v: unknown): v is RemoteTrendSource {
  return v === 'trending' || v === 'hellogithub'
}

/** GitStock 的三档周期；与热门页的 day/week/month 一一对应 */
export type TrendPeriod = 'daily' | 'weekly' | 'monthly'

export function trendPeriod(range: TrendingRange): TrendPeriod {
  if (range === 'day') return 'daily'
  if (range === 'month') return 'monthly'
  return 'weekly'
}

export const PERIOD_LABEL: Record<TrendPeriod, string> = {
  daily: '今日',
  weekly: '本周',
  monthly: '本月',
}

/* ------------------------------- 数据模型 ------------------------------- */

export interface TrendItem {
  repo: Repo
  /** 名次，从 1 起。过滤掉脏条目后重新编号，不用上游那个可能断号的 rank */
  rank: number
  /** 主指标文案：涨星 `+1293` 或热度 `1.9k 热度`；没有就是 null，别摆一个 +0 */
  delta: string | null
  /** 星数。第三方榜单不保证给，null 表示「不知道」，界面不能写成 0 */
  stars: number | null
  /** 条目的时间说明（快照日期 / 更新时间），没有就不显示 */
  meta: string | null
}

export interface TrendFetchResult {
  items: TrendItem[]
  /** 后面还有没有（只有 HelloGitHub 会翻页） */
  hasMore: boolean
}

/** 仓库的补充统计（第三方榜单不提供 star / fork / 语言时，用 GitHub 补） */
export interface RepoStat {
  stars: number
  forks: number
  language: string | null
}

export interface RepoStatsRequest {
  query: string
  /** GraphQL 别名，如 r0、r1 */
  aliases: string[]
  /** 与 aliases 一一对应的仓库全名 */
  fullNames: string[]
}

/**
 * 拼一个批量仓库统计查询。
 *
 * HelloGitHub 的精选接口没有 star / fork / 语言，逐条走 REST 一页就要 30 次请求；
 * GraphQL 把这些别名塞进一次查询，成本仍按一次算。仓库名用 JSON.stringify
 * 转义，避免名字里的引号破坏查询。
 */
export function repoStatsQuery(repos: Array<{ full_name: string }>): RepoStatsRequest | null {
  const rows: Array<{ owner: string; name: string; full: string }> = []
  const seen = new Set<string>()
  for (const r of repos) {
    const full = (r.full_name ?? '').trim()
    if (!full || seen.has(full.toLowerCase())) continue
    const [owner, name] = full.split('/')
    if (!owner || !name) continue
    seen.add(full.toLowerCase())
    rows.push({ owner, name, full })
    if (rows.length >= 50) break
  }
  if (rows.length === 0) return null
  const aliases = rows.map((_, i) => `r${i}`)
  const fields = rows
    .map(
      (r, i) =>
        `  ${aliases[i]}: repository(owner: ${JSON.stringify(r.owner)}, name: ${JSON.stringify(r.name)}) { stargazerCount forkCount primaryLanguage { name } }`,
    )
    .join('\n')
  return {
    query: `query {\n${fields}\n}`,
    aliases,
    fullNames: rows.map((r) => r.full),
  }
}

/** 解析批量统计结果；缺失的别名（仓库被删/无权限）直接跳过，不编造 0 */
export function parseRepoStats(data: unknown, aliases: string[], fullNames: string[]): Map<string, RepoStat> {
  const out = new Map<string, RepoStat>()
  if (!isObj(data)) return out
  for (let i = 0; i < aliases.length; i += 1) {
    const full = fullNames[i]
    if (!full) continue
    const node = data[aliases[i]]
    if (!isObj(node)) continue
    const stars = num(node.stargazerCount)
    const forks = num(node.forkCount)
    if (stars === null && forks === null) continue
    const lang = isObj(node.primaryLanguage) ? str(node.primaryLanguage.name) : null
    out.set(full, { stars: stars ?? 0, forks: forks ?? 0, language: lang })
  }
  return out
}

/* -------------------------------- 工具 --------------------------------- */

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** FNV-1a。第三方榜单没有仓库 id，用全名折一个稳定的负数，避开真实 id 的区间 */
function hashId(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/**
 * 拼一个能直接喂给现有列表 / 详情页的 Repo。
 * 第三方榜单给不出 `created_at`、`topics` 这些字段就不写 ——
 * 详情页打开时会按 owner/name 重新拉一份完整的。
 */
function buildRepo(o: {
  owner: string
  name: string
  description: string | null
  language: string | null
  stars: number
  forks: number
  pushedAt: string | null
}): Repo {
  const full = `${o.owner}/${o.name}`
  return {
    id: -(hashId(full) || 1),
    name: o.name,
    full_name: full,
    owner: o.owner,
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: o.description,
    language: o.language,
    stargazers_count: o.stars,
    forks_count: o.forks,
    // 榜单不是仓库本体，没有 pushed_at；给当天，避免界面算出「56 年前」
    pushed_at: o.pushedAt ?? new Date().toISOString(),
    default_branch: 'main',
  }
}

/**
 * HelloGitHub 的时间是 `2026-11-27T20:24:11`，既没有时区也没带 Z。
 * 交给 `Date.parse` 会按本地时区解释，跨时区能差出一天；统一当 UTC。
 */
function isoUtc(raw: string | null): string | null {
  if (!raw) return null
  const s = /(Z|[+-]\d{2}:\d{2})$/.test(raw) ? raw : `${raw}Z`
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

/** 月-日。榜单是「过去一段时间」的榜，年份摆在行里只会占地方 */
function monthDay(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const p = (n: number) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/* -------------------------------- 解析 --------------------------------- */

/**
 * GitStock 的响应：`{ date, period, items: [{ rank, owner, repo, description, … }] }`。
 *
 * 脏条目（缺 owner/repo、owner 里带斜杠）直接丢掉 —— 拼进列表会变成一个打不开的行。
 * 名次在过滤后重排：上游的 rank 是按它自己的列表给的，丢掉一条就会断号。
 */
export function parseGitStock(raw: unknown): TrendItem[] {
  if (!isObj(raw)) return []
  const list = raw.items
  if (!Array.isArray(list)) return []
  const out: TrendItem[] = []
  const seen = new Set<string>()
  for (const row of list) {
    if (!isObj(row)) continue
    const owner = str(row.owner)
    const name = str(row.repo)
    if (!owner || !name) continue
    if (owner.includes('/') || name.includes('/')) continue
    const full = `${owner}/${name}`
    const key = full.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)

    const stars = num(row.stars)
    const gained = num(row.stars_gained)
    const captured = num(row.captured_at)
    out.push({
      repo: buildRepo({
        owner,
        name,
        description: str(row.description),
        language: str(row.language),
        stars: stars ?? 0,
        forks: num(row.forks) ?? 0,
        pushedAt: captured ? new Date(captured * 1000).toISOString() : null,
      }),
      rank: out.length + 1,
      // 涨星是这份榜的主指标；上游没给就别摆一个「+0」当成没涨
      delta: gained !== null && gained > 0 ? `+${gained}` : null,
      stars,
      meta: captured ? monthDay(new Date(captured * 1000).toISOString()) : null,
    })
  }
  return out
}

/**
 * HelloGitHub 的响应：`{ success, page, data: [...], has_more }`。
 *
 * 它不给 star 数，也不给仓库 id —— 星数留 null（界面隐藏），
 * 主指标换成 `clicks_total`（这个站在自己站内的阅读数），标题与简介都是中文。
 */
export function parseHelloGitHub(raw: unknown): TrendFetchResult {
  if (!isObj(raw)) return { items: [], hasMore: false }
  const list = raw.data
  if (!Array.isArray(list)) return { items: [], hasMore: false }
  const out: TrendItem[] = []
  const seen = new Set<string>()
  for (const row of list) {
    if (!isObj(row)) continue
    const full = str(row.full_name)
    if (!full || !full.includes('/')) continue
    const key = full.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const [owner, name] = full.split('/')
    if (!owner || !name) continue
    const clicks = num(row.clicks_total)
    const updated = isoUtc(str(row.updated_at))
    out.push({
      repo: buildRepo({
        owner,
        name,
        // summary 是一段中文介绍，比 title（一句话标题）更适合两行版位
        description: str(row.summary) ?? str(row.title),
        language: str(row.primary_lang),
        // 星数不在这份数据里，0 只是占位；TrendItem.stars = null 让界面别显示
        stars: 0,
        forks: 0,
        pushedAt: updated,
      }),
      rank: out.length + 1,
      delta: clicks !== null && clicks > 0 ? `${compactNumber(clicks)} 热度` : null,
      stars: null,
      meta: monthDay(updated),
    })
  }
  return { items: out, hasMore: raw.has_more === true }
}

/* -------------------------------- 取数 --------------------------------- */

/** 注入点：单测里换成假的，生产走原生 / fetch 两条通道 */
export type TrendHttp = (url: string) => Promise<unknown>

/**
 * 连不上（断网 / 被跨域拦掉 / 超时）。
 *
 * 单独一个类是因为同一个「连不上」在不同来源下要说不同的话：
 * GitStock 回 `ACAO: *`，连不上就是网络问题；
 * HelloGitHub 只对自己的域开跨域，网页端连不上其实是它的跨域策略挡的，
 * 让用户「换个网络再试」会一直试到怀疑人生。
 */
export class TrendNetError extends Error {
  constructor(
    readonly host: string,
    message: string,
  ) {
    super(message)
    this.name = 'TrendNetError'
  }
}

const TRENDING_URL = 'https://gitstock.org/api/v1/github/trending'
const HELLOGITHUB_URL = 'https://api.hellogithub.com/v1/'

/** 从 URL 里取主机名，用在「连不上 xxx」这类提示里 */
function hostOf(url: string): string {
  const m = /^https?:\/\/([^/?#]+)/i.exec(url)
  return m?.[1] ?? url
}

const TIMEOUT_MS = 15_000

/**
 * 默认取数通道。
 *
 * 原生端走 CapacitorHttp：HelloGitHub 只对自己的域回 `ACAO`，WebView 里的 fetch
 * 一定被拦；原生请求不发预检，直接读到 JSON。
 * 网页端只能用 fetch —— GitStock 回 `ACAO: *`，网页也能用。
 */
export const defaultTrendHttp: TrendHttp = async (url) => {
  if (isNativeShell()) {
    const CapacitorHttp = await nativeHttpPlugin()
    if (!CapacitorHttp) throw new Error('当前环境没有原生 HTTP 通道')
    const res = await CapacitorHttp.request({
      url,
      method: 'GET',
      responseType: 'json',
      headers: { Accept: 'application/json' },
      connectTimeout: TIMEOUT_MS,
      readTimeout: TIMEOUT_MS,
    })
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`榜单服务返回 HTTP ${res.status}（${hostOf(url)}）`)
    }
    // 有的平台会把 JSON 当字符串塞进 data
    if (typeof res.data === 'string') {
      try {
        return JSON.parse(res.data)
      } catch {
        throw new Error(`${hostOf(url)} 返回的不是 JSON`)
      }
    }
    return res.data
  }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
    if (!res.ok) throw new Error(`榜单服务返回 HTTP ${res.status}（${hostOf(url)}）`)
    return (await res.json()) as unknown
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new TrendNetError(hostOf(url), `${hostOf(url)} 响应太慢，稍后再试`)
    }
    // 跨域被拦和断网在 fetch 里都是 TypeError，分不出来，只能一起说
    if (err instanceof TypeError) {
      throw new TrendNetError(hostOf(url), `连不上 ${hostOf(url)}，换个网络再试`)
    }
    throw err
  } finally {
    clearTimeout(timer)
  }
}

export interface FetchTrendOptions {
  period?: TrendPeriod
  page?: number
  http?: TrendHttp
}

/**
 * 取一份第三方榜单。抛错只有三种：连不上、HTTP 非 2xx、返回的东西不认识。
 * 空列表不算错 —— 上游确实可能给出空榜（比如刚上线还没有快照）。
 */
export async function fetchTrend(
  source: RemoteTrendSource,
  opts: FetchTrendOptions = {},
): Promise<TrendFetchResult> {
  const http = opts.http ?? defaultTrendHttp
  const meta = TREND_SOURCES[source]

  try {
    if (source === 'trending') {
      const period = opts.period ?? 'daily'
      const url = `${TRENDING_URL}?period=${period}&description_lang=zh`
      const raw = await http(url)
      if (!isObj(raw) || !Array.isArray(raw.items)) {
        throw new Error('原站榜单返回的格式对不上，可能改版了')
      }
      return { items: parseGitStock(raw), hasMore: false }
    }

    const page = Math.max(1, Math.floor(opts.page ?? 1))
    const url = `${HELLOGITHUB_URL}?sort_by=featured&page=${page}`
    const raw = await http(url)
    if (!isObj(raw) || !Array.isArray(raw.data)) {
      throw new Error('HelloGitHub 返回的格式对不上，可能改版了')
    }
    return parseHelloGitHub(raw)
  } catch (err) {
    /*
     * 网页端打不开 HelloGitHub 是它的跨域策略决定的，不是网络问题：
     * 它只对 hellogithub.com 自己回 `Access-Control-Allow-Origin`，
     * 原生请求不发预检，所以只有 App 能读。这句话必须说清楚，
     * 否则用户会一直换网络重试。
     */
    if (err instanceof TrendNetError && meta.nativeOnly && !isNativeShell()) {
      throw new Error('HelloGitHub 只对自己的站点开放跨域，网页版读不到；用 App 打开这一榜')
    }
    throw err
  }
}

/* -------------------------------- 缓存 --------------------------------- */

/**
 * 一份榜单快照。按 (来源, 周期) 分开存。
 *
 * 和热门页那份 `hotCache` 的区别：不按账号分 —— 这两家给的都是公开数据，
 * 换个账号看到的一模一样，没必要存两遍。
 */
export interface TrendCacheEntry {
  /** 写入时间（毫秒） */
  at: number
  items: TrendItem[]
  /** 已经翻到第几页（只有 HelloGitHub 用得上） */
  page: number
  hasMore: boolean
}

const MEMORY_MAX = 8
const memory = new Map<string, TrendCacheEntry>()

export function trendKey(source: RemoteTrendSource, period: TrendPeriod): string {
  return `${source}|${period}`
}

function storageKey(key: string): string {
  return `ghx.trends.v1.${key}`
}

/** 落盘前过一遍：只留公开仓库，条数封顶 —— 设备存储是有限的 */
export function sanitizeTrendItems(items: TrendItem[]): TrendItem[] {
  return items
    .filter((it) => it?.repo && typeof it.repo.full_name === 'string' && !it.repo.private)
    .slice(0, 80)
    .map((it) => ({
      repo: it.repo,
      rank: it.rank,
      delta: it.delta,
      stars: it.stars,
      meta: it.meta,
    }))
}

export function parseTrendEntry(
  raw: string | null,
  maxAge: number,
  now: number = Date.now(),
): TrendCacheEntry | null {
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as Partial<TrendCacheEntry>
    if (!d || typeof d !== 'object') return null
    if (typeof d.at !== 'number' || !Number.isFinite(d.at)) return null
    if (!Array.isArray(d.items)) return null
    // 时钟回拨时年龄为负：按刚确认过处理，别让时间错乱把整份缓存作废
    const age = Math.max(0, now - d.at)
    if (age > maxAge) return null
    const items = sanitizeTrendItems(d.items as TrendItem[])
    if (items.length === 0) return null
    return {
      at: d.at,
      items,
      page: typeof d.page === 'number' && d.page > 0 ? Math.floor(d.page) : 1,
      hasMore: d.hasMore === true,
    }
  } catch {
    return null
  }
}

function putTrend(key: string, entry: TrendCacheEntry): void {
  memory.delete(key)
  memory.set(key, entry)
  while (memory.size > MEMORY_MAX) {
    const oldest = memory.keys().next()
    if (oldest.done) break
    memory.delete(oldest.value)
  }
}

export function peekTrend(key: string): TrendCacheEntry | null {
  return memory.get(key) ?? null
}

export function clearTrendMemory(): void {
  memory.clear()
}

export async function loadTrendEntry(
  kv: KV | null,
  key: string,
  maxAge: number,
  now: number = Date.now(),
): Promise<TrendCacheEntry | null> {
  const hit = memory.get(key)
  if (hit) return hit
  if (!kv) return null
  try {
    const entry = parseTrendEntry(await kv.get(storageKey(key)), maxAge, now)
    if (entry) putTrend(key, entry)
    return entry
  } catch {
    return null
  }
}

export async function saveTrendEntry(
  kv: KV | null,
  key: string,
  entry: TrendCacheEntry,
): Promise<void> {
  putTrend(key, entry)
  if (!kv) return
  try {
    await kv.set(
      storageKey(key),
      JSON.stringify({ ...entry, items: sanitizeTrendItems(entry.items) }),
    )
  } catch {
    /* 存不下不影响本次会话 */
  }
}
