import { describe, expect, it } from 'vitest'
import { decideSwipe, swipeThreshold } from '../swipe'

/** 227px 圆屏上的一次合格右滑 */
const base = {
  dx: 60,
  dy: 4,
  ms: 220,
  width: 227,
  depth: 0,
  tabIndex: 1,
  tabCount: 3,
}

describe('swipeThreshold', () => {
  it('按屏宽 16% 缩放', () => {
    expect(swipeThreshold(227)).toBeCloseTo(36.32, 2)
    expect(swipeThreshold(300)).toBeCloseTo(44, 2) // 48 被上限压住
  })

  it('窄屏不低于 20px，上限 44px', () => {
    expect(swipeThreshold(100)).toBe(20)
    expect(swipeThreshold(1000)).toBe(44)
  })

  it('宽度异常时退回最小阈值', () => {
    expect(swipeThreshold(0)).toBe(20)
    expect(swipeThreshold(Number.NaN)).toBe(20)
  })
})

describe('decideSwipe：主界面切页签', () => {
  it('右滑去上一个页签', () => {
    expect(decideSwipe(base)).toBe('prev')
  })

  it('左滑去下一个页签', () => {
    expect(decideSwipe({ ...base, dx: -60 })).toBe('next')
  })

  it('已经在第一个页签时右滑不再动', () => {
    expect(decideSwipe({ ...base, tabIndex: 0 })).toBeNull()
  })

  it('已经在最后一个页签时左滑不再动', () => {
    expect(decideSwipe({ ...base, dx: -60, tabIndex: 2 })).toBeNull()
  })

  it('只有一个页签时左右滑都不动', () => {
    expect(decideSwipe({ ...base, tabIndex: 0, tabCount: 1 })).toBeNull()
    expect(decideSwipe({ ...base, dx: -60, tabIndex: 0, tabCount: 1 })).toBeNull()
  })

  it('页签下标未知（-1）时不猜', () => {
    expect(decideSwipe({ ...base, tabIndex: -1 })).toBeNull()
  })
})

describe('decideSwipe：二级页面返回', () => {
  it('右滑返回上一级', () => {
    expect(decideSwipe({ ...base, depth: 2 })).toBe('back')
  })

  it('二级页面左滑不返回 —— 那是想滚内容，不能退栈', () => {
    expect(decideSwipe({ ...base, depth: 1, dx: -80 })).toBeNull()
  })

  it('二级页面里页签下标不参与判定', () => {
    expect(decideSwipe({ ...base, depth: 1, tabIndex: -1 })).toBe('back')
  })
})

describe('decideSwipe：什么样的动作不算滑', () => {
  it('位移不够阈值', () => {
    expect(decideSwipe({ ...base, dx: 30 })).toBeNull()
  })

  it('斜着划：垂直分量更大，判定为滚列表', () => {
    expect(decideSwipe({ ...base, dx: 60, dy: 50 })).toBeNull()
  })

  it('水平刚好压过垂直的 1.5 倍才算', () => {
    expect(decideSwipe({ ...base, dx: 60, dy: 40 })).toBe('prev') // 60 >= 60
    expect(decideSwipe({ ...base, dx: 60, dy: 41 })).toBeNull()
  })

  it('按住拖太久不像滑', () => {
    expect(decideSwipe({ ...base, ms: 1200 })).toBeNull()
    // 刚好 900ms 还算数，超过才放弃
    expect(decideSwipe({ ...base, ms: 900 })).toBe('prev')
  })

  it('时间戳异常时放弃', () => {
    expect(decideSwipe({ ...base, ms: 0 })).toBeNull()
    expect(decideSwipe({ ...base, ms: -5 })).toBeNull()
  })

  it('坐标是 NaN 时放弃', () => {
    expect(decideSwipe({ ...base, dx: Number.NaN })).toBeNull()
    expect(decideSwipe({ ...base, dy: Number.NaN })).toBeNull()
  })
})
