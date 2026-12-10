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

  it('横向窗口不认：宽高比大于 1.3', () => {
    expect(looksLikeWatch(320, 200)).toBe(false)
    expect(looksLikeWatch(400, 300)).toBe(false)
  })

  it('安卓小窗不认：320×360 不是表盘', () => {
    // 0.89 的宽高比落在 0.68~1.3 之内，所以上界管不到它 —— 尺寸阈值本来就分不开
    // 「最小的自由窗口」和「方表」（两者都是三百来 px 见方）。
    // 真正的分界在样式层：矮窗口那一段主动排除手表，手表段排在它之后。
    // 这里只锁住一件事：这几个尺寸不该被纯尺寸判定当成表盘。
    // （320×360 若被判成表盘，底栏会压成 34px 的一排图标，整段手表样式套在电话窗口上。）
    expect(looksLikeWatch(900, 500)).toBe(false)
    expect(looksLikeWatch(360, 400)).toBe(false)
  })

  it('真表盘仍认：圆表 1:1，带内容区下移的方表略高于宽', () => {
    expect(looksLikeWatch(227, 227)).toBe(true)
    expect(looksLikeWatch(320, 300)).toBe(true)
    expect(looksLikeWatch(227, 260)).toBe(true)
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

  it('内联脚本猜的裸 watch 不算原生断言：小窗要能退回手机', () => {
    // index.html 先按视口猜一个 `watch`，运行时必须还判得回来。
    // 早期这里把 `watch` 当成了原生结论，于是 320×360 一旦被猜中手表就再也回不去 ——
    // 底栏只剩 34px、整段手表样式套在一个电话窗口上。
    expect(watchFormOf({ width: 360, height: 560, native: 'watch' })).toBe('phone')
    expect(watchFormOf({ width: 227, height: 227, native: 'watch' })).toBe('watch-square')
  })
})
