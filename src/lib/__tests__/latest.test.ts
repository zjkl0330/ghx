import { describe, expect, it } from 'vitest'
import { LatestGate } from '../latest'

describe('LatestGate', () => {
  it('首张票就是最新的', () => {
    const g = new LatestGate()
    const t = g.begin()
    expect(g.isCurrent(t)).toBe(true)
  })

  it('领新票后旧票作废', () => {
    const g = new LatestGate()
    const old = g.begin()
    const now = g.begin()
    expect(g.isCurrent(now)).toBe(true)
    expect(g.isCurrent(old)).toBe(false)
  })

  it('invalidate 后所有在途票都作废', () => {
    const g = new LatestGate()
    const t = g.begin()
    g.invalidate()
    expect(g.isCurrent(t)).toBe(false)
  })

  it('invalidate 之后领的新票有效', () => {
    const g = new LatestGate()
    g.begin()
    g.invalidate()
    const t = g.begin()
    expect(g.isCurrent(t)).toBe(true)
  })

  it('没领过票的 0 永远不算最新', () => {
    const g = new LatestGate()
    // 连 invalidate 都还没发生时 seq 就是 0，别把「没票」当成「最新那张」
    expect(g.isCurrent(0)).toBe(false)
    g.begin()
    expect(g.isCurrent(0)).toBe(false)
  })

  it('连续 invalidate 不产出有效票，票号只增不减', () => {
    const g = new LatestGate()
    const a = g.begin()
    g.invalidate()
    g.invalidate()
    const b = g.begin()
    expect(b).toBeGreaterThan(a)
    expect(g.isCurrent(a)).toBe(false)
    expect(g.isCurrent(b)).toBe(true)
  })
})
