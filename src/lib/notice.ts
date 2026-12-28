/**
 * 公告（notice）。
 *
 * 目的很具体：作者想让「装了旧 APK 的人」在 App 里看到一句提醒 ——
 * 「0.9.x 有数据迁移的坑，请升到 1.8.2」这类话。装不装是用户的事，
 * 但至少得让人在**不发新版**的前提下说得出这句话。
 *
 * 所以公告不随 APK 打包，而是运行时从本仓库的一个公开 JSON 拉：
 *
 *   https://raw.githubusercontent.com/zjkl0330/ghx/main/docs/notice.json
 *
 * 作者改这个文件 → push → 所有装过 App 的机器下次启动/进「关于」就能看到。
 * 不用发版、不用动代码。代价是必须有一个能访问 raw 的线路。
 *
 * 为什么不做「服务端推送」：ghx 是纯前端直连 api.github.com，没有后端；
 * FCM 要服务端与谷歌服务，国内机型基本收不到。拉取 + 本地去重是最省事
 * 且真能跑起来的形态。
 *
 * 文件格式（版本号放宽，缺字段一律按「没有公告」处理）：
 *
 * <pre>
 * {
 *   "notices": [
 *     {
 *       "id": "2026-07-drop-0.9",
 *       "title": "0.9 及更早的版本请升级",
 *       "body": "Markdown 正文",
 *       "level": "warn",            // info | warn | critical
 *       "minVersion": "0.0.0",      // 本机版本 >= 这个才显示
 *       "maxVersion": "0.9.99",     // 本机版本 <= 这个才显示；缺省表示不限
 *       "until": "2026-12-31",      // 之后不再显示
 *       "link": "https://..."       // 可选，正文下的一个按钮
 *     }
 *   ]
 * }
 * </pre>
 *
 * 关键约束：
 * - **id 是去重键**：同一个 id 点过「知道了」就永久不再弹（只留一条可回看）；
 * - **绝不因为公告挂掉主功能**：拉取失败只记一笔，界面照常；
 * - **版本比较走 parseVersion/compareVersions**，与检查更新同一套，
 *   不自己写第二份「1.10 > 1.9」的字符串比较；
 * - **critical 不受「知道了」影响**：用户可以点掉这一次，但下次启动还会出现 ——
 *   那正是「必须让他看到」的语义。其余级别点掉就不再打扰。
 */

import { compareVersions, parseVersion } from './update'

export type NoticeLevel = 'info' | 'warn' | 'critical'

export interface Notice {
  id: string
  title: string
  body: string
  level: NoticeLevel
  /** 本机版本下限（含），缺省不限 */
  minVersion?: string
  /** 本机版本上限（含），缺省不限 */
  maxVersion?: string
  /** 截止日期 YYYY-MM-DD，那天之后不再显示 */
  until?: string
  /** 可选外链，正文下方渲染成一个按钮 */
  link?: string
}

export const NOTICE_URL =
  'https://raw.githubusercontent.com/zjkl0330/ghx/main/docs/notice.json'

/** 点过「知道了」的 id，逗号分隔。critical 不写这里 */
export const NOTICE_ACK_KEY = 'ghx.notice.ack'
/** 上一次拉取到的时间，用来节流（10 分钟一次） */
export const NOTICE_FETCH_KEY = 'ghx.notice.at'

const LEVELS: NoticeLevel[] = ['info', 'warn', 'critical']

/** 把任意 JSON 解析成公告数组：坏条目丢掉，不抛。 */
export function parseNotices(raw: unknown): Notice[] {
  const list = (raw as { notices?: unknown })?.notices
  if (!Array.isArray(list)) return []
  const out: Notice[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const id = typeof o.id === 'string' ? o.id.trim() : ''
    const title = typeof o.title === 'string' ? o.title.trim() : ''
    if (!id || !title) continue
    const level = LEVELS.includes(o.level as NoticeLevel) ? (o.level as NoticeLevel) : 'info'
    const body = typeof o.body === 'string' ? o.body : ''
    const n: Notice = { id, title, body, level }
    if (typeof o.minVersion === 'string' && o.minVersion.trim()) n.minVersion = o.minVersion.trim()
    if (typeof o.maxVersion === 'string' && o.maxVersion.trim()) n.maxVersion = o.maxVersion.trim()
    if (typeof o.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.until.trim())) n.until = o.until.trim()
    // 只认 http(s)：javascript: 之类混进公告就是一条可执行的注入
    if (typeof o.link === 'string' && /^https?:\/\//i.test(o.link.trim())) n.link = o.link.trim()
    // id 重复时留第一条：作者复制粘贴时最常见的手误
    if (!out.some((x) => x.id === id)) out.push(n)
  }
  return out
}

/** 本机版本落在 [min, max] 里吗。任一端解析失败就当作不限 */
export function inVersionRange(v: string, min?: string, max?: string): boolean {
  const cur = parseVersion(v)
  if (!cur) return true
  const curText = cur.join('.')
  // 比较走 compareVersions（它对无法解析的输入会抛），这里两端都先解析过
  const lo = min ? parseVersion(min) : null
  const hi = max ? parseVersion(max) : null
  if (lo && compareVersions(curText, lo.join('.')) < 0) return false
  if (hi && compareVersions(curText, hi.join('.')) > 0) return false
  return true
}

/** 日期戳 YYYY-MM-DD（本机时区）。until 用「整天」语义，当天仍然显示 */
export function dayOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/**
 * 现在该显示哪几条：版本命中、没过期、没被点掉（critical 例外）。
 * 排序固定为 critical → warn → info，同级按文件里的顺序，作者说了算。
 */
export function activeNotices(list: Notice[], opts: { version: string; acked?: string[]; now?: Date }): Notice[] {
  const acked = new Set(opts.acked ?? [])
  const today = dayOf(opts.now ?? new Date())
  const rank: Record<NoticeLevel, number> = { critical: 0, warn: 1, info: 2 }
  return list
    .filter((n) => inVersionRange(opts.version, n.minVersion, n.maxVersion))
    .filter((n) => !n.until || n.until >= today)
    .filter((n) => n.level === 'critical' || !acked.has(n.id))
    .map((n, i) => ({ n, i }))
    .sort((a, b) => rank[a.n.level] - rank[b.n.level] || a.i - b.i)
    .map((x) => x.n)
}

/** 编号是否带日期前缀（`2026-12-01-xxx`）。只有这种才谈得上「新的在上」 */
const DATED_ID = /^\d{4}-\d{2}-\d{2}/

/**
 * 往期公告：不按版本、过期、已读过滤，只按编号倒序。
 *
 * 带日期前缀的编号（`2026-12-01-xxx`）按倒序排，新的在上；不带日期的保持
 * 原文件顺序 —— 对一串 `fix-1` 这种编号做字符串倒序只会得到莫名其妙的顺序。
 * 两类混排时带日期的排在前面（它们至少是可比较的）。
 *
 * 已过期的条目也留着：「上周那条说了什么」正是用户翻历史的原因。
 */
export function historyNotices(list: Notice[]): Notice[] {
  return list
    .map((n, i) => ({ n, i }))
    .sort((a, b) => {
      const da = DATED_ID.test(a.n.id)
      const db = DATED_ID.test(b.n.id)
      if (da && db) {
        const byId = b.n.id.localeCompare(a.n.id)
        return byId !== 0 ? byId : a.i - b.i
      }
      if (da !== db) return da ? -1 : 1
      return a.i - b.i
    })
    .map((x) => x.n)
}

/** 读 ack 列表；脏值当空，重复项去掉 */
export function parseAck(raw: string | null | undefined): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const part of (raw ?? '').split(',')) {
    const id = part.trim()
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function serializeAck(ids: string[]): string {
  // 去重并保序：重复点「知道了」不该让这行越来越长
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of ids) {
    if (!id || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out.join(',')
}

/**
 * 「知道了」要不要落盘。
 *
 * critical 故意不落盘：它表达的是「这件事你必须知道」，用户点掉只是
 * 关掉这一次；下次启动仍然会看到。若想让用户彻底清掉，作者把级别降到
 * warn 即可 —— 级别的语义因此必须写清楚，否则作者会以为按钮坏了。
 */
export function shouldAck(n: Notice): boolean {
  return n.level !== 'critical'
}

/** 拉取节流：距上次成功拉取不足 minMs 就不必再问 */
export function shouldFetch(lastAt: number | null | undefined, now: number, minMs = 10 * 60 * 1000): boolean {
  if (!lastAt || !Number.isFinite(lastAt)) return true
  return now - lastAt >= minMs || now < lastAt
}

/** 公告正文里的链接目标：去掉首尾空白，只放行 http(s) */
export function safeLink(raw: string | undefined): string | null {
  const v = (raw ?? '').trim()
  return /^https?:\/\//i.test(v) ? v : null
}

/**
 * 真正去网上拿公告。
 *
 * 和 `parseNotices` 分开是为了两件事：
 * 1. 解析逻辑能被单测覆盖，不必起 HTTP 服务；
 * 2. 网络失败必须是一种**正常返回**（空数组 + err），不能是异常 ——
 *    公告只是附带信息，任何情况下都不该让启动流程多一个 try/catch。
 *
 * `cache: 'no-store'` 是必需的：raw.githubusercontent.com 带 300 秒左右的
 * CDN 缓存，作者刚改完文件就想验证「有没有生效」时会被缓存耍一次。
 * 内置超时 8 秒：一个说明性文件拿不到就拿不到，不能挂在启动路径上。
 */
export async function fetchNotices(opts: {
  url?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  signal?: AbortSignal
} = {}): Promise<{ list: Notice[]; error?: string }> {
  const url = opts.url ?? NOTICE_URL
  const doFetch = opts.fetchImpl ?? globalThis.fetch
  const timeoutMs = opts.timeoutMs ?? 8000
  if (typeof doFetch !== 'function') return { list: [], error: '当前环境不支持 fetch' }

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  const onOuterAbort = () => ctrl.abort()
  opts.signal?.addEventListener('abort', onOuterAbort)
  try {
    const res = await doFetch(url, {
      cache: 'no-store',
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    })
    if (!res.ok) return { list: [], error: `HTTP ${res.status}` }
    // 用 text 再 JSON.parse 而不是 res.json()：要给「返回了一段 HTML 错误页」
    // 这种情况留一条能看懂的错误信息，而不是一个语法错误
    const text = await res.text()
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return { list: [], error: '返回的不是 JSON' }
    }
    return { list: parseNotices(raw) }
  } catch (err) {
    const msg = (err as Error)?.name === 'AbortError' ? '拉取超时' : ((err as Error)?.message ?? '网络错误')
    return { list: [], error: msg }
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onOuterAbort)
  }
}
