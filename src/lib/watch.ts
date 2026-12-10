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
/**
 * 宽高比范围：圆表 1:1，方表也是 1:1；留出系统字体缩放造成的轻微偏差。
 *
 * 上界从 1.45 收到 1.3：1.45 会放进 320×480 之外那些「矮而宽」的视口，
 * 而那已经是手机横屏小窗的形状了。手表没有 1.3 以上的比例 ——
 * 圆表 1:1、方表 1:1，带内容区下移的方表最多 1.15 左右。
 *
 * 光靠比例还挡不住 320×360（0.89，正好落在区间里），那是安卓自由窗口的
 * 默认最小尺寸，另见下面的 WINDOW_MIN_W。
 */
export const WATCH_MIN_RATIO = 0.68
export const WATCH_MAX_RATIO = 1.3
/**
 * 安卓自由窗口的默认最小尺寸：320×360。只看宽高比分不开它和方表 ——
 * 0.89 正好落在 0.68~1.3 里，得单独排掉。
 *
 * 判据取「宽 ≥ 300 且高 > 宽 + 8」：320×360（1.125）落进去，
 * 而 227×260 的表（1.145）宽度不够、320×320 的方表高度也没超过宽度，都不误伤。
 * 手表不会长到 300 宽又比宽度高一截 —— 圆表 1:1，方表也 1:1。
 */
export const WINDOW_MIN_W = 300
export const WINDOW_TALL_OVER = 8

/**
 * 这个视口像不像手表。
 * 纯函数，供内联脚本、单测和运行时共用同一组阈值（改这里必须同步 index.html）。
 */
export function looksLikeWatch(width: number, height: number): boolean {
  if (!Number.isFinite(width) || !Number.isFinite(height)) return false
  if (width <= 0 || height <= 0) return false
  if (width > WATCH_MAX_SIDE || height > WATCH_MAX_HEIGHT) return false
  /* 320 宽、比宽高出一截 —— 那是自由窗口的最小尺寸，不是表盘 */
  if (width >= WINDOW_MIN_W && height > width + WINDOW_TALL_OVER) return false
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
  /**
   * 原生 WatchBridge 注入的 data-form；没有原生壳时为 null。
   *
   * 只有原生会写 `phone`。内联脚本猜出来的是裸 `watch`，运行时自己写下的是
   * `watch-square` / `watch-round` —— 这两个都不是「原生断言」，喂回来只能得到
   * 同一个结论，正好落到下面的尺寸判断。早期这里把任何 `native` 都当真，
   * 结果 `applyWatchForm` 读到自己上一轮写的 `watch-square`，就再也改不回来了：
   * 视口从小窗放大到手机尺寸，`data-form` 仍停在手表上。
   */
  native?: string | null
}): WatchForm {
  const native = input.native ?? null
  /*
   * 只认「原生说了什么」。内联脚本猜出来的裸 `watch` 是**还没有结论**，
   * 不能当成原生断言 —— 早期这里把它当成「已经确定是手表」，于是
   * `applyWatchForm` 读到 index.html 写下的 `watch`，直接返回握手表的结论，
   * 永远走不到尺寸判断：320×360 的小窗因此一直停在手表形态，
   * 视口后来变回手机尺寸也不会恢复。
   */
  if (native === 'watch') return looksLikeWatch(input.width, input.height) ? 'watch-square' : 'phone'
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
