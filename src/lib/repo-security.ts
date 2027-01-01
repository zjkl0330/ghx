/**
 * 仓库安全告警与洞察的只读数据。
 *
 * 对应 Tentako 的 Dependabot / code scanning / secret scanning / traffic：
 * 都走 GitHub REST，只有仓库管理员可见；调用方拿到 403/404 时按无权限展示。
 */
export interface AlertCount {
  state: string
  count: number
}

/** 把 REST 数组压成按 state 计数的分布 */
export function countAlerts(list: Array<{ state?: string }>): AlertCount[] {
  const m = new Map<string, number>()
  for (const a of list) {
    const key = a.state ?? 'unknown'
    m.set(key, (m.get(key) ?? 0) + 1)
  }
  return [...m.entries()].map(([state, count]) => ({ state, count })).sort((a, b) => b.count - a.count)
}

/** /repos/{o}/{r}/traffic/views 的日数据（只取最近 14 天） */
export interface TrafficDay {
  timestamp: string
  count: number
  uniques: number
}

export function parseTrafficDays(raw: unknown): TrafficDay[] {
  const views = (raw as { views?: Array<{ timestamp?: string; count?: number; uniques?: number }> })?.views
  if (!Array.isArray(views)) return []
  return views
    .filter((v) => typeof v.timestamp === 'string')
    .map((v) => ({
      timestamp: v.timestamp as string,
      count: Number(v.count) || 0,
      uniques: Number(v.uniques) || 0,
    }))
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
}

/** 合并 Dependabot / code scanning / secret scanning 三张表的告警分布 */
export function securitySummary(input: {
  dependabot?: Array<{ state?: string }>
  codeScanning?: Array<{ state?: string }>
  secretScanning?: Array<{ state?: string }>
}): { total: number; bySource: Array<{ source: string; states: AlertCount[] }> } {
  const sources = [
    { source: 'Dependabot', states: countAlerts(input.dependabot ?? []) },
    { source: 'Code scanning', states: countAlerts(input.codeScanning ?? []) },
    { source: 'Secret scanning', states: countAlerts(input.secretScanning ?? []) },
  ].filter((s) => s.states.length > 0)
  const total = sources.reduce((n, s) => n + s.states.reduce((m, x) => m + x.count, 0), 0)
  return { total, bySource: sources }
}
