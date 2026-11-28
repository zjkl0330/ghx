import { describe, expect, it } from 'vitest'
import {
  SEARCH_LOG_MAX,
  SEARCH_LOG_MAX_LEN,
  parseSearchLog,
  pushSearchLog,
  searchLogKey,
} from '../searchlog'

describe('parseSearchLog 读回来的那份', () => {
  it('不是数组一律当空', () => {
    expect(parseSearchLog(null)).toEqual([])
    expect(parseSearchLog('')).toEqual([])
    expect(parseSearchLog('{}')).toEqual([])
    expect(parseSearchLog('"abc"')).toEqual([])
    expect(parseSearchLog('不是 json')).toEqual([])
  })

  it('跳过非字符串与空白项', () => {
    expect(parseSearchLog('["a", 3, null, "  ", "b"]')).toEqual(['a', 'b'])
  })

  it('去重不区分大小写，保留第一次出现的写法', () => {
    expect(parseSearchLog('["React", "react", "Vue"]')).toEqual(['React', 'Vue'])
  })

  it('超过上限只留前面几条', () => {
    const raw = JSON.stringify(Array.from({ length: 20 }, (_, i) => `kw${i}`))
    expect(parseSearchLog(raw)).toHaveLength(SEARCH_LOG_MAX)
  })

  it('超长的单条按上限截断', () => {
    const long = 'x'.repeat(SEARCH_LOG_MAX_LEN + 30)
    expect(parseSearchLog(JSON.stringify([long]))[0]).toHaveLength(SEARCH_LOG_MAX_LEN)
  })
})

describe('pushSearchLog 压一条进去', () => {
  it('新的排在最前', () => {
    expect(pushSearchLog(['b', 'c'], 'a')).toEqual(['a', 'b', 'c'])
  })

  it('已存在的词移到最前，不重复', () => {
    expect(pushSearchLog(['b', 'a', 'c'], 'a')).toEqual(['a', 'b', 'c'])
  })

  it('大小写不同算同一个词，但保留这次的写法', () => {
    expect(pushSearchLog(['React'], 'react')).toEqual(['react'])
  })

  it('空串与纯空白不记', () => {
    const list = ['a']
    expect(pushSearchLog(list, '   ')).toEqual(['a'])
    expect(pushSearchLog(list, '')).toEqual(['a'])
  })

  it('前后空白被 trim 掉', () => {
    expect(pushSearchLog([], '  vue  ')).toEqual(['vue'])
  })

  it('超过上限时挤掉最老的', () => {
    const full = Array.from({ length: SEARCH_LOG_MAX }, (_, i) => `k${i}`)
    const next = pushSearchLog(full, 'new')
    expect(next).toHaveLength(SEARCH_LOG_MAX)
    expect(next[0]).toBe('new')
    expect(next).not.toContain(`k${SEARCH_LOG_MAX - 1}`)
  })

  it('不改入参', () => {
    const list = ['a']
    pushSearchLog(list, 'b')
    expect(list).toEqual(['a'])
  })
})

describe('存储键', () => {
  it('按令牌分开，避免多账号看到彼此的搜索词', () => {
    expect(searchLogKey('t1')).not.toBe(searchLogKey('t2'))
  })

  it('没有令牌时落到游客那格', () => {
    expect(searchLogKey('')).toBe(searchLogKey('anon'))
  })
})
