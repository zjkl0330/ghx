import { describe, expect, it } from 'vitest'
import { countAlerts, parseTrafficDays, securitySummary } from '../repo-security'

describe('仓库安全与洞察', () => {
  it('告警按 state 计数并排序', () => {
    expect(countAlerts([{ state: 'open' }, { state: 'open' }, { state: 'dismissed' }])).toEqual([
      { state: 'open', count: 2 },
      { state: 'dismissed', count: 1 },
    ])
  })

  it('流量按时间倒序解析，坏条目跳过', () => {
    const days = parseTrafficDays({
      views: [
        { timestamp: '2026-01-01T00:00:00Z', count: 3, uniques: 2 },
        { count: 5 },
        { timestamp: '2026-01-02T00:00:00Z', count: 8, uniques: 6 },
      ],
    })
    expect(days.map((d) => d.count)).toEqual([8, 3])
  })

  it('三类告警合并汇总', () => {
    const s = securitySummary({
      dependabot: [{ state: 'open' }],
      codeScanning: [{ state: 'open' }, { state: 'fixed' }],
      secretScanning: [],
    })
    expect(s.total).toBe(3)
    expect(s.bySource.map((x) => x.source)).toEqual(['Dependabot', 'Code scanning'])
  })
})
