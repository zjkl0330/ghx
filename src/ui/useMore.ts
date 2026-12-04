/**
 * 列表「加载更多」。
 *
 * 首屏仍由 `useLoad` 负责（它管缓存、重试、错误态），这里只处理后续页：
 * 给页码、拿一页、累加、判断到底。
 *
 * 四个细节：
 * 1. **筛选一变就清空**。否则「只看关闭」的列表里会混着上一轮「全部」的第二页。
 * 2. **用 ref 记页码与在途状态**。闭包里的 state 是旧的，连点两次会拉同一页。
 * 3. **不满一页就判定到底**。比数 `Link` 头稳，镜像站经常把响应头吃掉。
 * 4. **筛选变了就作废在途分页的票**。旧页晚到不能拼到新列表尾巴上，也不能
 *    把新一轮刚设上的 busy / loading 清掉 —— 那会让「加载更多」看似结束、
 *    实际同一页被重复拉。
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { LatestGate } from '../lib/latest'

export interface MoreState<T> {
  /** 后续页累积下来的条目（不含首屏） */
  items: T[]
  loading: boolean
  done: boolean
  loadMore: () => void
  error: string | null
}

export function useMore<T>(
  fetchPage: (page: number) => Promise<T[]>,
  pageSize: number,
  deps: unknown[],
): MoreState<T> {
  const [items, setItems] = useState<T[]>([])
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const page = useRef(2)
  const busy = useRef(false)
  const ended = useRef(false)
  const alive = useRef(true)
  const gate = useRef(new LatestGate())

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      gate.current.invalidate()
    }
  }, [])

  useEffect(() => {
    // 筛选变了：在途分页的票全部作废，旧页回来一律不认
    gate.current.invalidate()
    page.current = 2
    busy.current = false
    ended.current = false
    // 旧票不会再收 loading，这里必须自己关，否则会一直转圈
    setLoading(false)
    setItems([])
    setDone(false)
    setError(null)
    // deps 由调用方给出：筛选条件、搜索词、仓库
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  const loadMore = useCallback(() => {
    if (busy.current || ended.current) return
    busy.current = true
    setLoading(true)
    setError(null)
    const target = page.current
    const ticket = gate.current.begin()
    void fetchPage(target)
      .then((got) => {
        if (!alive.current || !gate.current.isCurrent(ticket)) return
        page.current = target + 1
        setItems((prev) => [...prev, ...got])
        if (got.length < pageSize) {
          ended.current = true
          setDone(true)
        }
      })
      .catch((err: unknown) => {
        if (!alive.current || !gate.current.isCurrent(ticket)) return
        // 停在这一页，页码不前进 —— 用户再点一次就是重试
        setError((err as Error).message || '加载失败')
      })
      .finally(() => {
        // 旧票不许动新一轮的 busy / loading：那一轮可能正在飞
        if (!alive.current || !gate.current.isCurrent(ticket)) return
        busy.current = false
        setLoading(false)
      })
  }, [fetchPage, pageSize])

  return { items, loading, done, loadMore, error }
}
