import type { MotionLevel } from './appearance'

/**
 * 动效三档的时长表。
 *
 * CSS 侧走 `--mo-*` 变量（见 theme.css），但页面滑动、融球、弹层高度这些是
 * JS 在驱动的（WAAPI / rAF），拿不到 CSS 过渡的时长，只好在这里给一份。
 * 两边必须对得上，否则「CSS 已经收完、JS 还在飘」会露馅：
 * 跟手档 130/300/160 对应 CSS 的 60/90/130ms 标度，标准档 200/430/280 对应 120/160/220ms。
 */
export interface MotionProfile {
  /** 切页签的横向滑入（ms），0 表示不滑 */
  page: number
  /** 底栏融球（ms），0 表示直接落位 */
  goo: number
  /** 弹层从底部升起的位移（ms） */
  sheet: number
}

const PROFILES: Record<MotionLevel, MotionProfile> = {
  snappy: { page: 130, goo: 300, sheet: 160 },
  full: { page: 200, goo: 430, sheet: 280 },
  calm: { page: 0, goo: 0, sheet: 0 },
}

export function motionProfile(level: MotionLevel): MotionProfile {
  return PROFILES[level] ?? PROFILES.full
}

/** 系统级的「减少动态效果」。无障碍设置优先于应用内偏好，这条不能反过来 */
export function prefersReducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

/**
 * 当前生效的档位。读 <html data-motion> 而不是 React state：
 * 兼容模式（safe=1）会在 applyAppearance 里把它压成 calm，
 * 各处 JS 动画如果只看 state，就会在崩溃过的机器上照跑不误。
 */
export function currentMotion(): MotionLevel {
  const v = globalThis.document?.documentElement?.dataset.motion
  return v === 'snappy' || v === 'full' || v === 'calm' ? v : 'snappy'
}
