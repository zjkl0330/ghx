import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { recall, recallScroll, remember, rememberScroll } from '../lib/sheetstate'

/**
 * 和 useState 一样，但值会留在 `src/lib/sheetstate` 的会话缓存里。
 *
 * 用在「关掉就卸载」的弹层里：组件重新挂载时先读回上次的值，
 * 界面上就不会出现「退回来搜索框空了、筛选回到全部」这种重启感。
 * key 要能区分对象（比如复刻列表按仓库名分开），否则换个仓库会看到上一个的残留。
 */
export function useKeptState<T>(key: string, init: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => recall(key, typeof init === 'function' ? (init as () => T)() : init))
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((cur) => remember(key, typeof next === 'function' ? (next as (c: T) => T)(cur) : next))
    },
    [key],
  )
  return [value, set]
}

/**
 * 把滚动容器的位置记在该 key 下，重新挂载时自动落回原位。
 *
 * 挂在真正滚动的那个元素上（本项目里是 `.sheet` 自己，它 overflow-y:auto）。
 * 首帧内容常常还没铺开（skeleton → 列表），高度不够时 scrollTop 会被浏览器夹到 0，
 * 所以在下一帧再补一次 —— 只补一次，避免和用户正在进行的滑动打架。
 */
export function useKeptScroll<T extends HTMLElement = HTMLDivElement>(key: string) {
  const ref = useRef<T | null>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const onScroll = () => rememberScroll(key, el.scrollTop)
    el.addEventListener('scroll', onScroll, { passive: true })

    const y = recallScroll(key)
    let raf = 0
    let tries = 0
    // 手指一碰就放弃回位：内容陆续铺开时自动追位置，但绝不和正在滑的人抢
    if (y > 0) {
      const stop = () => {
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        tries = 99
      }
      for (const ev of ['pointerdown', 'wheel', 'touchstart'] as const) {
        el.addEventListener(ev, stop, { passive: true })
      }
      const tick = () => {
        raf = 0
        if (tries >= 12) return
        tries += 1
        // 列表是异步铺开的（skeleton → 卡片、空表 → 复刻清单）：
        // 高度不够时浏览器会把 scrollTop 夹到 0，所以逐帧追，追上就停
        if (el.scrollTop >= y - 2) return
        el.scrollTop = y
        raf = requestAnimationFrame(tick)
      }
      el.scrollTop = y
      raf = requestAnimationFrame(tick)
    }

    return () => {
      if (raf) cancelAnimationFrame(raf)
      el.removeEventListener('scroll', onScroll)
      /*
       * 节点已经脱离文档时 scrollTop 是 0 —— React 拆弹层时先改 DOM 再跑被动
       * effect 的清理，这行要是无条件写回，会把刚才滚到的位置直接抹成 0，
       * 退回来就永远在顶部。只在还挂在文档上时补记。
       */
      if (el.isConnected) rememberScroll(key, el.scrollTop)
    }
  }, [key])

  return ref
}
