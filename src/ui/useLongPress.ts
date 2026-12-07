import { useCallback, useEffect, useRef } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'

interface Options {
  /** 按住多久算长按。默认 480ms：比系统「长按选择文字」略短，手感不拖 */
  delay?: number
  /** 手指移动超过这个距离就当成滚动，取消长按 */
  move?: number
}

/**
 * 长按识别。返回的一组处理器直接挂在元素上，长按到点回调传入的 payload。
 *
 * 为什么用 Pointer Events：同一份代码同时吃手指、鼠标与手表触屏，不必写
 * touchstart + mousedown 两套（两套并存时 Chrome 还会派发合成的 mouse 事件，
 * 一次长按能触发两次回调）。
 *
 * 另一个必须处理的细节：长按触发后，抬手浏览器可能补一个 click。
 * 调用方要在 onClick 里先问 `takeFired()` —— 否则「长按复制」会顺带把文件下载了。
 * 但不是所有内核长按都会补 click（Android 触摸长按通常不补），所以标记必须
 * 自己过期：否则「吞掉这一次点击」会变成吞掉下一次正常点击，用户要按两下才有反应。
 */
export function useLongPress<T>(onFire: (payload: T) => void, opts: Options = {}) {
  const delay = opts.delay ?? 480
  const move = opts.move ?? 8
  /** 长按触发后，click 标签最多保留这么久；没有 click 来消耗就自动作废 */
  const FIRED_TTL = 900

  const timer = useRef<number | null>(null)
  const firedTimer = useRef<number | null>(null)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const payload = useRef<T | null>(null)
  const fired = useRef(false)
  const cb = useRef(onFire)
  cb.current = onFire

  const clear = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    origin.current = null
  }, [])

  const markFired = useCallback(() => {
    fired.current = true
    if (firedTimer.current !== null) window.clearTimeout(firedTimer.current)
    firedTimer.current = window.setTimeout(() => {
      firedTimer.current = null
      fired.current = false
    }, FIRED_TTL)
  }, [])

  // 组件卸掉时计时器还在跑，回调会打进已卸载的元素，顺手清掉
  useEffect(
    () => () => {
      clear()
      if (firedTimer.current !== null) window.clearTimeout(firedTimer.current)
    },
    [clear],
  )

  function arm(e: ReactPointerEvent, data: T) {
    // 鼠标只认左键；右键交给 onContextMenu，不然两颗键都能弹长按
    if (e.pointerType === 'mouse' && e.button !== 0) return
    clear()
    fired.current = false
    origin.current = { x: e.clientX, y: e.clientY }
    payload.current = data
    timer.current = window.setTimeout(() => {
      timer.current = null
      markFired()
      if (payload.current !== null) cb.current(payload.current)
    }, delay)
  }

  function onMove(e: ReactPointerEvent) {
    const o = origin.current
    if (!o) return
    if (Math.abs(e.clientX - o.x) > move || Math.abs(e.clientY - o.y) > move) clear()
  }

  /** 右键菜单：桌面端不按住也能用；已经由计时器触发过就别再来一次 */
  function force(e: { preventDefault(): void }, data: T) {
    e.preventDefault()
    clear()
    if (fired.current) return
    markFired()
    cb.current(data)
  }

  return {
    down: arm,
    move: onMove,
    up: clear,
    cancel: clear,
    force,
    takeFired(): boolean {
      const was = fired.current
      if (was) {
        fired.current = false
        if (firedTimer.current !== null) {
          window.clearTimeout(firedTimer.current)
          firedTimer.current = null
        }
      }
      return was
    },
  }
}
