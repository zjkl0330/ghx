import { describe, expect, it } from 'vitest'
import { pollInterval, shouldCatchUp, shouldPoll } from '../pollgate'

describe('shouldPoll：后台与看不见的页面不刷', () => {
  const base = { active: true, visible: true, lastAt: 0, now: 10_000, minGap: 5_000 }

  it('切到后台一律不刷', () => {
    expect(shouldPoll({ ...base, active: false, lastAt: 1_000, now: 60_000 })).toBe(false)
  })

  it('页面被别的路由压住 / 锁屏盖住时不刷', () => {
    expect(shouldPoll({ ...base, visible: false, lastAt: 1_000, now: 60_000 })).toBe(false)
  })

  it('没刷过就刷', () => {
    expect(shouldPoll(base)).toBe(true)
  })

  it('间隔不够不刷，够了就刷', () => {
    expect(shouldPoll({ ...base, lastAt: 8_000, now: 10_000 })).toBe(false)
    expect(shouldPoll({ ...base, lastAt: 5_000, now: 10_000 })).toBe(true)
  })

  it('时钟回拨时宁可多刷一次，也不一直不刷', () => {
    expect(shouldPoll({ ...base, lastAt: 20_000, now: 10_000 })).toBe(true)
  })

  it('前台 + 可见 + 过期，三个条件缺一不可', () => {
    const ok = { active: true, visible: true, lastAt: 0, now: 0, minGap: 1 }
    expect(shouldPoll(ok)).toBe(true)
    expect(shouldPoll({ ...ok, active: false })).toBe(false)
    expect(shouldPoll({ ...ok, visible: false })).toBe(false)
  })
})

describe('shouldCatchUp：回到前台补刷', () => {
  it('从没刷过就补', () => {
    expect(shouldCatchUp(0, 1_000, 5_000)).toBe(true)
  })

  it('切出去两秒就回来，不补（屏幕上那份还是新的）', () => {
    expect(shouldCatchUp(9_000, 11_000, 5_000)).toBe(false)
  })

  it('隔得久了要补', () => {
    expect(shouldCatchUp(1_000, 11_000, 5_000)).toBe(true)
  })
})

describe('pollInterval：有活才刷得勤', () => {
  it('有运行中的任务按忙的档位', () => {
    expect(pollInterval(true, 12_000, 60_000)).toBe(12_000)
  })

  it('空闲退到分钟级', () => {
    expect(pollInterval(false, 12_000, 60_000)).toBe(60_000)
  })

  it('idle 比 busy 还短时以 busy 为准，别把频率调得更勤', () => {
    expect(pollInterval(false, 12_000, 1_000)).toBe(12_000)
  })

  it('忙的档位有下限，防止 0 或负数把定时器打成死循环', () => {
    expect(pollInterval(true, 0, 60_000)).toBe(1_000)
    expect(pollInterval(true, -5, 60_000)).toBe(1_000)
  })
})
