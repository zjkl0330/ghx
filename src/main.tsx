import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { watchKeyboard } from './lib/keyboard'

const el = document.getElementById('root')
if (!el) throw new Error('缺少 #root 挂载点')

/*
 * 键盘让位在整页级只装一次：它写的是 :root 上的变量，与路由、账号无关。
 * 原生端另有 MainActivity 推的 `--inset-ime`，两者在 CSS 里取 max，不会重复让位。
 */
watchKeyboard()

/*
 * 桌面壳：给 <html> 打一个标记，让样式知道「这是宽屏窗口，不是手机横屏」。
 * 手机横屏时内容要铺满（两侧留白很难看），桌面窗口不需要 —— 列表拉满整屏
 * 反而难读，所以桌面单独收一档宽度。
 */
if (window.ghxDesktop?.desktop) {
  document.documentElement.setAttribute('data-desktop', '1')
}

createRoot(el).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
