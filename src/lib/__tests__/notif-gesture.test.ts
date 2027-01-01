import { describe, expect, it } from 'vitest'
import { decideNotifSwipe } from '../notif-gesture'

describe('通知行内手势', () => {
  it('右滑完成、左滑已读', () => {
    expect(decideNotifSwipe({ dx: 100, dy: 5, ms: 300 })).toBe('done')
    expect(decideNotifSwipe({ dx: -100, dy: 5, ms: 300 })).toBe('read')
  })
  it('位移不够、斜滑、超时都不触发', () => {
    expect(decideNotifSwipe({ dx: 60, dy: 5, ms: 300 })).toBeNull()
    expect(decideNotifSwipe({ dx: 100, dy: 70, ms: 300 })).toBeNull()
    expect(decideNotifSwipe({ dx: 100, dy: 5, ms: 900 })).toBeNull()
    expect(decideNotifSwipe({ dx: 100, dy: 5, ms: 0 })).toBeNull()
  })
})
