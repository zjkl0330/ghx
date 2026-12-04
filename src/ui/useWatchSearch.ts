import { useEffect, useRef, useState } from 'react'

/**
 * 手表上把搜索框折叠成顶栏里的一个放大镜。
 *
 * 仓库页、星标页、热门页三处共用同一套状态：搜索是低频操作，却常驻一行
 * （手表上 22–23px，正好是一整行列表）。折叠后这一行直接还给列表，想搜时
 * 点顶栏放大镜再展开。
 *
 * 两条不能省的规则：
 *
 * 1. 搜索词非空时必须展开。否则列表还在按词过滤，屏幕上却找不到那个词，
 *    看着像「列表莫名其妙少了一半」—— 从仓库详情退回来最容易撞上。
 * 2. 挂载时就带词（同上）算展开，但不抢焦点，不然退回列表立刻弹键盘，
 *    把刚露出来的列表又盖住一半。
 */
export function useWatchSearch(query: string) {
  const [open, setOpen] = useState(() => query.trim() !== '')
  const inputRef = useRef<HTMLInputElement>(null)
  /** 只有「用户点开」这一次需要聚焦，挂载时的自动展开不聚焦 */
  const focusNext = useRef(false)

  // 外部塞进关键词（点历史、从详情退回来）时跟着展开
  useEffect(() => {
    if (query) setOpen(true)
  }, [query])

  useEffect(() => {
    if (!open || !focusNext.current) return
    focusNext.current = false
    inputRef.current?.focus()
  }, [open])

  /** 点放大镜：展开并聚焦；已经展开时只负责把焦点拿回来 */
  function show() {
    if (open) {
      inputRef.current?.focus()
      return
    }
    focusNext.current = true
    setOpen(true)
  }

  /**
   * 失焦时收起，但只在没输入内容时收。
   * 有词还收起的话，用户会看到被过滤过的列表配一个消失的搜索框。
   */
  function foldIfEmpty() {
    if (!query) setOpen(false)
  }

  return { open, show, foldIfEmpty, inputRef }
}
