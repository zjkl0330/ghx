/**
 * 通知收件箱的行内横向手势判定（对应 Tentako 的 swipe done / read）。
 *
 * 只做纯计算，不碰 DOM：
 * - 右滑：标记完成（从收件箱移出）
 * - 左滑：标记已读 / 未读
 * 与全局页签滑动互不干扰：本组件在 touchmove 里锁定横向手势后 stopPropagation，
 * 且这里用更严格的水平主导比例，避免滚动列表时误触。
 */
export type NotifSwipeAction = 'done' | 'read'

/** 触发一次行内手势所需的最小水平位移（CSS px） */
export const NOTIF_SWIPE_PX = 72
/** 水平位移至少是垂直位移的多少倍 */
export const NOTIF_SWIPE_DOMINANCE = 2
/** 最长手势时长（毫秒） */
export const NOTIF_SWIPE_MAX_MS = 800

export function decideNotifSwipe(input: {
  dx: number
  dy: number
  ms: number
}): NotifSwipeAction | null {
  const { dx, dy, ms } = input
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(ms)) return null
  if (ms <= 0 || ms > NOTIF_SWIPE_MAX_MS) return null
  if (Math.abs(dx) < NOTIF_SWIPE_PX) return null
  if (Math.abs(dx) < Math.abs(dy) * NOTIF_SWIPE_DOMINANCE) return null
  return dx > 0 ? 'done' : 'read'
}
