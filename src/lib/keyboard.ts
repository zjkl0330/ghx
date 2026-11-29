/**
 * 软键盘让位。
 *
 * Android 侧的权威数据来自原生：`decorFitsSystemWindows=false` 之后窗口不再缩小，
 * `adjustResize` 失效，输入法只以 IME inset 的形式报上来，MainActivity 已把它写成
 * `--inset-ime`。这里补的是另一半 —— 浏览器、桌面壳、以及没拿到 insets 的老壳：
 * 用 `visualViewport` 与 `innerHeight` 的差值自己量。
 *
 * 两条来源在 CSS 里取 `max()`（见 theme.css 的 `--kb`），谁有值用谁，不会重复让位。
 *
 * 只做「量」和「写变量」，不碰布局。真正的让位交给 `.app`、`.sheet` 读 `--kb` ——
 * 面板是 `position: fixed`，贴的是布局视口底边，不吃 `.app` 的 padding，
 * 所以 v1.3.3 之前密钥密码框会被键盘整个盖住。
 */

/**
 * 键盘至少占这么高才算「真弹起来了」。
 *
 * 移动浏览器收起地址栏会让视口长高 50~80px，和键盘差了一个数量级；
 * 卡在 120px 上，既能滤掉地址栏，也不会误伤矮屏上的小键盘。
 */
export const KEYBOARD_MIN = 120

/**
 * 由视口尺寸算键盘高度（CSS px）。
 *
 * `viewportTop` 是 visualViewport 相对布局视口的偏移：iOS 在键盘弹起后会把
 * 可视区整体上移，不减掉这一段就会把键盘高度算大。
 */
export function keyboardInset(
  innerHeight: number,
  viewportHeight: number,
  viewportTop = 0,
): number {
  if (!Number.isFinite(innerHeight) || !Number.isFinite(viewportHeight)) return 0
  if (innerHeight <= 0 || viewportHeight < 0) return 0
  const top = Number.isFinite(viewportTop) ? Math.max(0, viewportTop) : 0
  const gap = innerHeight - viewportHeight - top
  if (!Number.isFinite(gap) || gap < KEYBOARD_MIN) return 0
  return Math.round(gap)
}

/**
 * 键盘把正在编辑的框顶出滚动区时，把它滚回来。
 *
 * 只在弹层里做：页面本身有自己的滚动容器与「回到顶部」逻辑，全局 scrollIntoView
 * 会把用户正在看的位置拽走。等一帧再滚 —— CSS 变量刚写下去，布局还没重排。
 */
function keepActiveVisible(doc: Document): void {
  const el = doc.activeElement
  if (!el || typeof (el as HTMLElement).closest !== 'function') return
  const box = (el as HTMLElement).closest('.sheet')
  if (!box) return
  const win = doc.defaultView
  if (!win) return
  win.requestAnimationFrame(() => {
    try {
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } catch {
      /* 老 WebView 不认 options 对象，忽略：底部已抬高，框通常仍然可见 */
    }
  })
}

/**
 * 开始监听视口变化，把键盘高度写进 `--vv-ime`，并打上 `data-vv-ime`。
 *
 * 返回的函数用于卸载（路由热更新 / 测试）。重复调用是安全的：
 * 每个实例只写自己的变量，卸载时清掉。
 */
export function watchKeyboard(doc: Document = document, win: Window = window): () => void {
  const root = doc.documentElement
  const vv = win.visualViewport
  if (!vv) return () => {}

  let frame = 0
  let last = -1

  const sync = () => {
    frame = 0
    const next = keyboardInset(win.innerHeight, vv.height, vv.offsetTop)
    if (next === last) return
    last = next
    root.style.setProperty('--vv-ime', `${next}px`)
    if (next > 0) {
      root.setAttribute('data-vv-ime', '1')
      keepActiveVisible(doc)
    } else {
      root.removeAttribute('data-vv-ime')
    }
  }

  // 键盘动画期间 resize 会连发十几帧，合并到下一帧算一次就够
  const schedule = () => {
    if (!frame) frame = win.requestAnimationFrame(sync)
  }

  vv.addEventListener('resize', schedule)
  vv.addEventListener('scroll', schedule)
  win.addEventListener('orientationchange', schedule)
  sync()

  return () => {
    vv.removeEventListener('resize', schedule)
    vv.removeEventListener('scroll', schedule)
    win.removeEventListener('orientationchange', schedule)
    if (frame) win.cancelAnimationFrame(frame)
    root.style.removeProperty('--vv-ime')
    root.removeAttribute('data-vv-ime')
  }
}
