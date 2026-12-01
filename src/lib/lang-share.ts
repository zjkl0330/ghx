import { langColor } from './lang-color'

/**
 * 一门语言在仓库里占多少。
 *
 * `pct` 是 0.1% 为单位的整数除法算出来的，并且**各项加起来一定是 100.0**：
 * 直接对每项做四舍五入会得到 33.3 + 33.3 + 33.3 = 99.9 这种结果，
 * 用户看到三行加起来不到 100 会以为是算错了。差额补到字节数最多的那项上，
 * 它的基数大，补 0.1 对真实值的影响最小。
 */
export interface LangShare {
  name: string
  bytes: number
  /** 百分比，保留一位小数；全部项相加等于 100 */
  pct: number
  color: string
  /** 尾部合并出来的「其它 N 种」，不是真实语言名 */
  rest?: boolean
  /** 被合并进「其它」的语言数量，只在 rest 上出现 */
  restCount?: number
}

/**
 * 把 `/languages` 返回的 `{ 语言: 字节数 }` 整理成占比列表。
 *
 * - 非数字、负数、0 一律丢掉：GitHub 偶尔会给出 0 字节的语言（空目录识别）
 * - 按字节降序，同字节按名字排 —— 不排序的话对象键顺序会随接口抖动，每次打开顺序都不一样
 * - 超过 `limit` 的合并成「其它」，点开发丝的人也不需要看到第 9 门语言
 */
export function languageShares(raw: Record<string, number> | null | undefined, limit = 4): LangShare[] {
  if (!raw || typeof raw !== 'object') return []

  const entries: Array<[string, number]> = []
  for (const [name, bytes] of Object.entries(raw)) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) continue
    entries.push([name, bytes])
  }
  if (entries.length === 0) return []

  entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))

  const total = entries.reduce((n, [, b]) => n + b, 0)
  const headCount = Math.max(1, Math.floor(limit))
  const head = entries.slice(0, headCount)
  const tail = entries.slice(headCount)

  const rows: Array<{ name: string; bytes: number; rest?: boolean; restCount?: number }> = head.map(
    ([name, bytes]) => ({ name, bytes }),
  )
  if (tail.length > 0) {
    rows.push({
      name: tail.length === 1 ? tail[0][0] : '其它',
      bytes: tail.reduce((n, [, b]) => n + b, 0),
      rest: tail.length > 1 ? true : undefined,
      restCount: tail.length > 1 ? tail.length : undefined,
    })
  }

  // 以 0.1% 为单位先取整，再把误差补到字节最多的一项
  const units = rows.map((r) => Math.round((r.bytes / total) * 1000))
  const drift = 1000 - units.reduce((n, u) => n + u, 0)
  units[0] += drift

  return rows.map((r, i) => ({
    name: r.name,
    bytes: r.bytes,
    pct: units[i] / 10,
    color: r.rest ? langColor(null) : langColor(r.name),
    ...(r.rest ? { rest: true, restCount: r.restCount } : {}),
  }))
}
