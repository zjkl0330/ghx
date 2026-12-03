/**
 * 手表形态识别（Wear OS / 安卓 11 起）。
 *
 * 三处要判断，必须给同一个答案：
 * 1. index.html 的内联脚本 —— React 挂载前打 `data-form="watch"`，避免先用手机布局渲染一帧；
 * 2. 原生 WatchBridge —— 精确区分圆屏 / 方屏（`Configuration.isScreenRound()`）；
 * 3. 这里 —— 页面运行时的兜底，以及给 JS 逻辑一个统一的入口。
 *
 * 为什么不用 UA 判断：Wear OS 的 WebView UA 和手机完全一样（都带 `Android 11; ... wv`），
 * 靠 UA 只会在真机上把手机认成手表、把手表认成手机。
 * 尺寸才是设备形态唯一可靠的信号 —— 手表是「方形视口」，宽高都 ≤ 340/400 CSS px；
 * 最窄的手机是 320×480，高宽比 1.5，落在范围外。
 */

export type WatchForm = 'phone' | 'watch-round' | 'watch-square'

/** 视口上限（CSS px）：320 见方的表 + 一点余量，手机 320×480 进不来 */
export const WATCH_MAX_SIDE = 340
export const WATCH_MAX_HEIGHT = 400
/** 宽高比范围：圆表 1:1，方表也是 1:1；留出系统字体缩放造成的轻微偏差 */
export const WATCH_MIN_RATIO = 0.68
export const WATCH_MAX_RATIO = 1.45

/**
 * 这个视口像不像手表。
 * 纯函数，供内联脚本、单测和运行时共用同一组阈值（改这里必须同步 index.html）。
 */
export function looksLikeWatch(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false
  if (width <= 0 || height <= 0) return false
  if (width > WATCH_MAX_SIDE || height > WATCH_MAX_HEIGHT) return false
  const ratio = width / height
  return ratio >= WATCH_MIN_RATIO && ratio <= WATCH_MAX_RATIO
}

/**
 * 综合「原生给的形状」和「视口尺寸」得出最终形态。
 *
 * - 原生明确说自己是手表 → 用它的圆/方结论，不管视口算出来什么
 *   （系统字体放大后手表的视口可能超过阈值，这时不能退回手机布局）；
 * - 原生说是手机 → 尊重原生，避免 Web 端误判把手机变成手表；
 * - 原生没说话（浏览器 / 预览 / 老壳）→ 按尺寸猜，猜中一律当方屏，
 *   因为方屏不需要额外内边距，猜错也只损失一点留白，不会把内容裁掉。
 */
export function watchFormOf(input: {
  width: number
  height: number
  /** 原生注入的 data-form；没有原生壳时为 null */
  native?: string | null
}): WatchForm {
  const native = input.native ?? null
  if (native === 'watch-round' || native === 'watch-square') return native
  if (native === 'phone') return 'phone'
  return looksLikeWatch(input.width, input.height) ? 'watch-square' : 'phone'
}

/** 从 DOM 读视口与原生标记。原生标记优先，见 watchFormOf */
export function currentWatchForm(): WatchForm {
  if (typeof document === 'undefined' || typeof window === 'undefined') return 'phone'
  const root = document.documentElement
  const width = root.clientWidth || window.innerWidth || 0
  const height = root.clientHeight || window.innerHeight || 0
  return watchFormOf({ width, height, native: root.dataset.form ?? null })
}

/**
 * 把结论写到 `<html data-form>` 上，样式全部按这个属性展开。
 * 返回值给调用方决定是否要改布局逻辑（例如手表上收掉某些装饰）。
 */
export function applyWatchForm(): WatchForm {
  if (typeof document === 'undefined') return 'phone'
  const form = currentWatchForm()
  document.documentElement.dataset.form = form
  return form
}

/** 当前是不是手表（读 DOM，不重复算） */
export function isWatch(): boolean {
  if (typeof document === 'undefined') return false
  return (document.documentElement.dataset.form ?? '').startsWith('watch')
}
