import { describe, expect, it } from 'vitest'
import { looksLikeWatch, watchFormOf } from '../watch'

/**
 * 阈值以真机尺寸为准：
 * - 圆表 454×454 @2.0 → 227×227 CSS px
 * - 方表 320×320 @1.0 → 320×320
 * - 最窄的手机 320×480（iPhone SE / 老安卓）
 */
describe('looksLikeWatch', () => {
  it('圆表与方表都认', () => {
    expect(looksLikeWatch(227, 227)).toBe(true)
    expect(looksLikeWatch(320, 320)).toBe(true)
    expect(looksLikeWatch(240, 240)).toBe(true)
  })

  it('手机不认：320×480 的高宽比超出范围', () => {
    expect(looksLikeWatch(320, 480)).toBe(false)
    expect(looksLikeWatch(360, 640)).toBe(false)
  })

  it('横向窗口不认：宽高比大于 1.45', () => {
    expect(looksLikeWatch(320, 200)).toBe(false)
    expect(looksLikeWatch(400, 300)).toBe(false)
  })

  it('平板/桌面大视口不认', () => {
    expect(looksLikeWatch(768, 1024)).toBe(false)
    expect(looksLikeWatch(500, 500)).toBe(false)
  })

  it('脏值不认，不抛异常', () => {
    expect(looksLikeWatch(0, 0)).toBe(false)
    expect(looksLikeWatch(-1, 200)).toBe(false)
    expect(looksLikeWatch(Number.NaN, 227)).toBe(false)
    expect(looksLikeWatch(Number.POSITIVE_INFINITY, 227)).toBe(false)
  })
})

describe('watchFormOf', () => {
  it('原生说是圆表，尺寸超阈值也保持圆表', () => {
    // 系统字体放到最大时视口可能被撑到 360 宽，不能因此退回手机布局
    expect(watchFormOf({ width: 360, height: 360, native: 'watch-round' })).toBe('watch-round')
  })

  it('原生说是方表就信原生', () => {
    expect(watchFormOf({ width: 227, height: 227, native: 'watch-square' })).toBe('watch-square')
  })

  it('原生说是手机，即使尺寸像手表也不切成手表', () => {
    // 原生最清楚自己是什么；Web 端只做兜底，不做否决
    expect(watchFormOf({ width: 320, height: 320, native: 'phone' })).toBe('phone')
  })

  it('没有原生标记时按尺寸猜，猜中当方屏', () => {
    expect(watchFormOf({ width: 227, height: 227 })).toBe('watch-square')
    expect(watchFormOf({ width: 320, height: 320, native: null })).toBe('watch-square')
  })

  it('没有原生标记、尺寸也不像手表 → 手机', () => {
    expect(watchFormOf({ width: 390, height: 844 })).toBe('phone')
    expect(watchFormOf({ width: 1280, height: 800 })).toBe('phone')
  })

  it('原生给了不认识的值（旧版本/脏数据）时退回尺寸判断', () => {
    expect(watchFormOf({ width: 227, height: 227, native: 'watch' })).toBe('watch-square')
    expect(watchFormOf({ width: 390, height: 844, native: 'wearable' })).toBe('phone')
  })
})
