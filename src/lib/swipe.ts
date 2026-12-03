/**
 * 手表的横向滑动：判定「这一下到底算不算一次手势」，以及它该做什么。
 *
 * 为什么单独拎成纯函数：真机上手指速度、圆屏宽度、页签数量都会变，
 * 而浏览器里只能用一个固定视口去试。把阈值和优先级写成可测的规则，
 * 以后调手感改常量就行，不用在 effect 里翻条件分支。
 *
 * 三个动作：
 * - `back`：右滑退回上一级（Wear OS 的返回就是右滑）；
 * - `prev` / `next`：主界面左右滑，切上一个 / 下一个页签。
 *
 * 默认主界面页签是有序的，所以「上一页」= 下标减一，不做循环：
 * 从第一页右滑变成跳到最后一页，用户会以为手势失灵。
 */

export type SwipeKind = 'back' | 'prev' | 'next'

/** 一次滑动最多认多久。按住拖了半秒以上就不像「滑」，更像在挪动 */
export const SWIPE_MAX_MS = 900

/** 最小水平位移：再小就是手指抖动，或者是点按 */
export const SWIPE_MIN_PX = 20

/** 阈值上限。227px 的圆屏按 16% 算只有 36px，再大就滑不动了 */
export const SWIPE_MAX_MIN_PX = 44

/** 水平位移至少是垂直位移的多少倍。低于这个比例视为「在滚列表」 */
export const SWIPE_DOMINANCE = 1.5

/**
 * 判定阈值按屏宽缩放。
 *
 * 手表视口 227–340px：16% 落在 36–54px，上限压到 44px，
 * 保证最宽的手表也不至于要划半个屏幕。
 */
export function swipeThreshold(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return SWIPE_MIN_PX
  return Math.min(SWIPE_MAX_MIN_PX, Math.max(SWIPE_MIN_PX, width * 0.16))
}

export interface SwipeInput {
  /** 松手时的水平总位移，向右为正 */
  dx: number
  /** 松手时的垂直总位移，向下为正 */
  dy: number
  /** 从按下到松手的毫秒数 */
  ms: number
  /** 视口宽度（CSS px），用来算阈值 */
  width: number
  /** 返回栈深度。大于 0 说明当前在二级页面 */
  depth: number
  /** 当前页签下标，找不到时为 -1 */
  tabIndex: number
  /** 底栏可见页签总数 */
  tabCount: number
}

/**
 * 得出这一下该做什么；什么都不做时返回 null。
 *
 * 顺序上先判「是不是一次有效滑动」，再判「在哪个层级滑的」：
 * 二级页面里右滑是返回，跟页签无关；主界面才轮到切页签。
 */
export function decideSwipe(input: SwipeInput): SwipeKind | null {
  const { dx, dy, ms } = input
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(ms)) return null
  // 长按拖动、或者时间戳异常（0 / 负数），都不当滑动
  if (ms <= 0 || ms > SWIPE_MAX_MS) return null

  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax < swipeThreshold(input.width)) return null
  // 斜着划：垂直分量更大，用户想滚列表，别抢
  if (ax < ay * SWIPE_DOMINANCE) return null

  const forward = dx > 0
  if (input.depth > 0) return forward ? 'back' : null
  if (input.tabCount <= 1) return null
  if (input.tabIndex < 0) return null
  if (forward) return input.tabIndex > 0 ? 'prev' : null
  return input.tabIndex < input.tabCount - 1 ? 'next' : null
}
