import { useCallback, useEffect, useRef, useState } from 'react'
import { LatestGate } from '../lib/latest'

/**
 * 页面级数据加载。
 *
 * 每个页面都要「加载中 / 出错 / 重试 / 静默刷新」这一套，
 * 写 14 遍不如抽一个。`fn` 返回 null 表示条件不满足（比如还没选仓库），
 * 此时不请求也不报错。
 *
 * 竞态：切筛选只会让 deps 变，组件并不卸载，所以「alive」挡不住旧响应。
 * 每轮请求先领一张票，只有最新那张能写 data / error / loading —— 否则慢网下
 * 旧请求晚到会把「已关闭」的列表整块换回「开启中」，失败时还会给正常页面
 * 压一条红字。
 */
export function useLoad<T>(fn: () => Promise<T> | null, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)
  const gate = useRef(new LatestGate())
  const fnRef = useRef(fn)
  fnRef.current = fn

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
      // 卸载后已经没有 DOM 可写，但票还是要收掉：避免迟到的 finally 再动一次 state
      gate.current.invalidate()
    }
  }, [])

  const run = useCallback(async (silent = false) => {
    const ticket = gate.current.begin()
    const p = fnRef.current()
    if (!p) {
      // 条件不满足：这一轮到此为止，同时把上一轮留下的 loading 收掉
      setLoading(false)
      return
    }
    if (!silent) setLoading(true)
    setError(null)
    try {
      const v = await p
      if (alive.current && gate.current.isCurrent(ticket)) setData(v)
    } catch (err) {
      if (alive.current && gate.current.isCurrent(ticket)) setError((err as Error).message)
    } finally {
      // 旧票不能关掉新一轮的 loading：那一轮可能还在路上
      if (alive.current && gate.current.isCurrent(ticket)) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void run()
    // deps 由调用方给出，长度必须稳定
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, setData, loading, error, reload: run }
}
