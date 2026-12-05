import { currentMotion, motionProfile, prefersReducedMotion } from '../lib/motion'

/**
 * 切页签时的横向滑入。
 *
 * 手表屏幕小，切页签如果只是内容瞬间替换，很容易让人分不清「是点了底栏、
 * 还是滑了一下」。给一段位移 + 淡入，方向跟操作一致：左滑（下一个
 * 页签）从右边进来，右滑（上一个）从左边进来。
 *
 * 用 Web Animations API 而不是给元素挂 class：
 * 页面节点是复用的，挂 class 要等下一次渲染才生效，还得手动清掉；
 * `element.animate()` 立即开跑，结束自动清理，不参与 React 的渲染节奏。
 *
 * 时长跟动效档位走：跟手档 130ms、标准 200ms、精简 0（不滑）。
 * 系统的「减少动态效果」优先级最高，一律不滑。
 */
export function slidePageIn(direction: -1 | 1): Animation | null {
  if (typeof document === 'undefined') return null

  if (prefersReducedMotion()) return null
  const duration = motionProfile(currentMotion()).page
  if (duration <= 0) return null

  const page = document.querySelector('.app > .page') as HTMLElement | null
  if (!page || typeof page.animate !== 'function') return null

  // 38px ≈ 表盘直径的六分之一：够看出方向，又不至于把整页甩出去。
  // 跟手档把位移收到 30：时长只剩六成，同样的距离会像「甩过去」而不是滑过去。
  const offset = duration < 160 ? 30 : 38
  return page.animate(
    [
      { transform: `translateX(${direction * offset}px)`, opacity: 0.45 },
      { transform: 'translateX(0)', opacity: 1 },
    ],
    { duration, easing: 'cubic-bezier(0.2, 0.85, 0.25, 1)' },
  )
}
