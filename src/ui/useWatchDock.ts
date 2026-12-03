import { useEffect } from 'react'

/**
 * 手表底栏「下滑让位」。
 *
 * 227px 圆屏上，底栏 34px 高、离底还有 27px（避开表盘弧线），加上页面为它
 * 预留的底部内边距，一屏内容区只剩 69px —— 一行半仓库。搜索和筛选已经改成
 * 随列表滚走，底栏是最后一块一直悬着的东西。
 *
 * 所以：往下看列表时它滑出屏幕，手停下来 0.7 秒再回来。这样滚动过程中整屏
 * 都是内容，停下来又不会找不到页签入口。回到顶部（scrollTop ≈ 0）一律显示，
 * 避免刚进页面就看不到导航。
 *
 * 只在手表形态挂载。手机上底栏是常驻导航，收起会显得应用坏了。
 */

/** 向下滚过这么多才算「在看列表」，太小会把回弹抖动当滚动 */
const HIDE_AFTER_PX = 10

/** 向上滚这么多立刻让它回来，不必等定时器 */
const SHOW_AFTER_PX = 6

/** 停手多久恢复。太短会在每次停顿闪一下，太长会让人以为底栏没了 */
const RESTORE_MS = 700

export function useWatchDock(on: boolean) {
  useEffect(() => {
    const root = document.documentElement
    if (!on) {
      root.removeAttribute('data-dock')
      return
    }

    let last = 0
    let acc = 0
    let timer = 0
    let frame = 0
    let scroller: Element | null = null

    const show = () => {
      window.clearTimeout(timer)
      timer = 0
      root.removeAttribute('data-dock')
    }

    const onScroll = (e: Event) => {
      const target = e.target
      if (!(target instanceof Element)) return
      scroller = target
      // 滚动事件一帧可能来好几次，合并成一次布局读取
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!scroller) return
        const top = scroller.scrollTop
        const dy = top - last
        acc += dy
        last = top

        if (top <= 2) {
          acc = 0
          show()
          return
        }
        if (acc > HIDE_AFTER_PX) {
          acc = 0
          root.setAttribute('data-dock', 'away')
          window.clearTimeout(timer)
          timer = window.setTimeout(show, RESTORE_MS)
        } else if (acc < -SHOW_AFTER_PX) {
          acc = 0
          show()
        }
      })
    }

    // 滚动不冒泡，必须用捕获阶段在 document 上收
    document.addEventListener('scroll', onScroll, true)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      root.removeAttribute('data-dock')
    }
  }, [on])
}
