import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentMotion, motionProfile, prefersReducedMotion } from '../motion'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('motionProfile', () => {
  it('跟手档每一项都比标准档短', () => {
    const snappy = motionProfile('snappy')
    const full = motionProfile('full')
    expect(snappy.page).toBeLessThan(full.page)
    expect(snappy.goo).toBeLessThan(full.goo)
    expect(snappy.sheet).toBeLessThan(full.sheet)
  })

  it('跟手档最长的一段也在一瞬之内（不超过 320ms）', () => {
    const p = motionProfile('snappy')
    expect(Math.max(p.page, p.goo, p.sheet)).toBeLessThanOrEqual(320)
  })

  it('精简档不给时长，调用方据此跳过动画', () => {
    expect(motionProfile('calm')).toEqual({ page: 0, goo: 0, sheet: 0 })
  })

  it('未知档位按标准档兜底，不会算出 NaN', () => {
    const weird = motionProfile('fastest' as never)
    expect(weird).toEqual(motionProfile('full'))
    expect(Number.isFinite(weird.goo)).toBe(true)
  })
})

describe('currentMotion', () => {
  it('没有 DOM 时按默认的跟手档', () => {
    vi.stubGlobal('document', undefined)
    expect(currentMotion()).toBe('snappy')
  })

  it('读的是 <html data-motion>，不是调用方传进来的值', () => {
    vi.stubGlobal('document', { documentElement: { dataset: { motion: 'calm' } } })
    expect(currentMotion()).toBe('calm')
  })

  it('未知取值回到跟手档，不会把空字符串当档位', () => {
    vi.stubGlobal('document', { documentElement: { dataset: { motion: '' } } })
    expect(currentMotion()).toBe('snappy')
  })
})

describe('prefersReducedMotion', () => {
  it('匹配到系统减少动效时为 true', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    expect(prefersReducedMotion()).toBe(true)
  })

  it('没有 matchMedia（老 WebView）时按不减少处理', () => {
    vi.stubGlobal('matchMedia', undefined)
    expect(prefersReducedMotion()).toBe(false)
  })
})
