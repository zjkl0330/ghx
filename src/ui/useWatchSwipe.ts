import { useEffect, useRef } from 'react'
import { decideSwipe, type SwipeKind } from '../lib/swipe'

/**
 * 横向手势（手表与手机主界面共用）。
 *
 * 手机上系统返回手势占用屏幕边缘，所以手机模式传 edgeGuard 跳过边缘起手，
 * 从内容区左右滑仍然可以切页签 / 返回；列表里的横滚容器与输入框一律让路。
 *
 * 为什么用 touch 事件而不是 pointer：
 * 默认 `touch-action` 会把横向手势也交给原生滚动。Chromium 判定「这是滚动」
 * 之后会发 pointercancel，pointerup 永远不来 —— 手抬起来，手势却没结算。
 * 唯一能抢在滚动开始前表态的是 `touchmove` 里 `preventDefault()`，所以用一个
 * 非 passive 的 touchmove：方向锁定为横向就立刻掐掉原生滚动，竖向一律放行。
 *
 * 真正危险的是「滑完顺手抬手指」被识别成一次点击：列表行一点就进仓库，
 * 所以手势成立后要吃掉紧随其后的那一次 click。
 */

export interface SwipeEnv {
  /** 返回栈深度 */
  depth: number
  /** 当前页签下标 */
  tabIndex: number
  /** 底栏页签总数 */
  tabCount: number
}

/** 起手就在这些控件里，属于用户自己的操作，不抢 */
const SKIP_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]'

/** 位移超过这个值才锁定方向，太小会把抖动当手势 */
const LOCK_PX = 8

/** 横向手势成立后，多久内吃掉 click */
const CLICK_GUARD_MS = 400

/**
 * 从起手元素往上找「横向能滚的容器」。
 *
 * 筛选行、chips、代码块、手表顶栏都设了 `overflow-x: auto`，
 * 在这些地方横滑是在滚它自己 —— 用户想看后面的筛选条件，
 * 结果被切了页签，会很难受。
 */
function horizontalScroller(node: Element | null): Element | null {
  let el: Element | null = node
  while (el && el !== document.documentElement) {
    const cs = getComputedStyle(el)
    const ox = cs.overflowX
    if ((ox === 'auto' || ox === 'scroll') && el.scrollWidth > el.clientWidth + 2) return el
    el = el.parentElement
  }
  return null
}

/**
 * 这个容器还能不能再往 dx 的方向滚。
 *
 * 只看起手时的位置：滑动过程中浏览器可能已经滚了一点，
 * 用实时值会把「刚开始还有余量」误判成「已经到边缘」。
 */
function canScrollFurther(host: Element, left0: number, dx: number): boolean {
  if (dx > 0) return left0 > 0
  return left0 < host.scrollWidth - host.clientWidth - 1
}

function findTouch(list: TouchList, id: number): Touch | null {
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].identifier === id) return list[i]
  }
  return null
}

export function useWatchSwipe(
  enabled: boolean,
  env: SwipeEnv,
  onSwipe: (kind: SwipeKind) => void,
  opts?: { edgeGuard?: boolean },
): void {
  // 回调与层级每帧都会变，监听只装一次，所以经 ref 读最新值
  const envRef = useRef(env)
  envRef.current = env
  const cbRef = useRef(onSwipe)
  cbRef.current = onSwipe
  const edgeGuardRef = useRef(opts?.edgeGuard === true)
  edgeGuardRef.current = opts?.edgeGuard === true

  useEffect(() => {
    if (!enabled) return

    let live: {
      id: number
      x: number
      y: number
      lastX: number
      lastY: number
      t: number
      axis: 'none' | 'x' | 'y'
      /** 起手点在哪个横向滚动容器里；没有则为 null */
      host: Element | null
      /** 起手时那个容器的 scrollLeft */
      hostLeft: number
    } | null = null
    let swallowUntil = 0

    function onStart(e: TouchEvent) {
      live = null
      if (e.touches.length !== 1) return
      const touch = e.touches[0]
      // 手机：屏幕边缘留给系统返回手势，避免一次滑动触发两次返回
      if (edgeGuardRef.current) {
        const w = window.innerWidth || document.documentElement.clientWidth
        if (touch.clientX < 24 || touch.clientX > w - 24) return
      }
      const target = e.target instanceof Element ? e.target : null
      if (target?.closest(SKIP_SELECTOR)) return
      // 先记下是不是落在横滚容器里，方向不明时还不能决定让不让路
      const host = horizontalScroller(target)
      live = {
        id: touch.identifier,
        x: touch.clientX,
        y: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        t: e.timeStamp,
        axis: 'none',
        host,
        hostLeft: host ? host.scrollLeft : 0,
      }
    }

    function onMove(e: TouchEvent) {
      if (!live) return
      const touch = findTouch(e.touches, live.id)
      if (!touch) return
      live.lastX = touch.clientX
      live.lastY = touch.clientY
      if (live.axis === 'none') {
        const dx = touch.clientX - live.x
        const dy = touch.clientY - live.y
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return
        // 一旦锁定成竖滑就再不回头：手感上「已经在往下滚」就不该中途切页签
        live.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y'
      }
      if (live.axis !== 'x') return
      /*
       * 横滚容器还有余量时让路：用户是在滚标签条，不是在翻页。
       * 已经滑到头了才接管 —— 到头还继续滑，说明他要的是返回 / 切页签，
       * 这时候还把手指吞进滚动里，只会让人觉得「滑了没反应」。
       */
      if (live.host && canScrollFurther(live.host, live.hostLeft, touch.clientX - live.x)) {
        live = null
        return
      }
      if (e.cancelable) e.preventDefault()
    }

    function onEnd(e: TouchEvent) {
      if (!live) return
      const s = live
      const touch = findTouch(e.changedTouches, s.id)
      if (!touch) return
      live = null
      if (s.axis !== 'x') return
      const kind = decideSwipe({
        dx: touch.clientX - s.x,
        dy: touch.clientY - s.y,
        ms: e.timeStamp - s.t,
        width: document.documentElement.clientWidth,
        ...envRef.current,
      })
      if (!kind) return
      swallowUntil = performance.now() + CLICK_GUARD_MS
      cbRef.current(kind)
    }

    function onCancel(e: TouchEvent) {
      if (live && findTouch(e.changedTouches, live.id)) live = null
    }

    /**
     * 手势成立后浏览器仍可能派发一次 click（松手位置下面那一行）。
     * 不拦的话「右滑返回」会同时把下面那行仓库点开。
     */
    function onClick(e: MouseEvent) {
      if (performance.now() > swallowUntil) return
      swallowUntil = 0
      e.preventDefault()
      e.stopPropagation()
    }

    // capture：列表行、代码块里可能有 stopPropagation，冒泡阶段会漏掉起手点
    window.addEventListener('touchstart', onStart, { passive: true, capture: true })
    window.addEventListener('touchmove', onMove, { passive: false, capture: true })
    window.addEventListener('touchend', onEnd, { passive: true, capture: true })
    window.addEventListener('touchcancel', onCancel, { passive: true, capture: true })
    document.addEventListener('click', onClick, true)
    return () => {
      window.removeEventListener('touchstart', onStart, true)
      window.removeEventListener('touchmove', onMove, true)
      window.removeEventListener('touchend', onEnd, true)
      window.removeEventListener('touchcancel', onCancel, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [enabled])
}
