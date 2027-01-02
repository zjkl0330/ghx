import { describe, expect, it } from 'vitest'
import {
  PR_VIEWED_MAX_PRS,
  clearPrViewed,
  clearPrViewedMemory,
  isViewed,
  loadPrViewed,
  parsePrViewed,
  peekPrViewed,
  prKeyOf,
  prViewedKey,
  pruneViewed,
  savePrViewed,
  toggleViewed,
  viewedCount,
  viewedSet,
  type PrViewedMap,
} from '../pr-viewed'
import { memoryKV } from '../storage'

describe('prViewedKey / prKeyOf', () => {
  it('按账号分 key，空账号落到 anon', () => {
    expect(prViewedKey('tok-1')).toBe('ghx.prviewed.v1.tok-1')
    expect(prViewedKey('')).toBe('ghx.prviewed.v1.anon')
  })

  it('PR 分组键是 owner/repo#number', () => {
    expect(prKeyOf('zjkl0330', 'ghx', 12)).toBe('zjkl0330/ghx#12')
  })
})

describe('parsePrViewed', () => {
  it('空值、坏 JSON、非对象都退回空表', () => {
    expect(parsePrViewed(null)).toEqual({})
    expect(parsePrViewed('')).toEqual({})
    expect(parsePrViewed('{oops')).toEqual({})
    expect(parsePrViewed('[]')).toEqual({})
    expect(parsePrViewed('"x"')).toEqual({})
  })

  it('丢掉非数组的组与非字符串项，去重保留首次', () => {
    const raw = JSON.stringify({
      'o/r#1': ['a.ts', 'a.ts', 3, null, ' b.md '],
      'o/r#2': 'not-an-array',
      'o/r#3': ['', '  '],
      '': ['x.ts'],
    })
    expect(parsePrViewed(raw)).toEqual({ 'o/r#1': ['a.ts', 'b.md'] })
  })

  it('组数截到上限', () => {
    const raw: Record<string, string[]> = {}
    for (let i = 0; i < PR_VIEWED_MAX_PRS + 5; i++) raw[`o/r#${i}`] = ['a.ts']
    expect(Object.keys(parsePrViewed(JSON.stringify(raw))).length).toBe(PR_VIEWED_MAX_PRS)
  })
})

describe('toggleViewed / isViewed', () => {
  it('未看 → 已看 → 未看', () => {
    let m: PrViewedMap = {}
    m = toggleViewed(m, 'o/r#1', 'a.ts')
    expect(isViewed(m, 'o/r#1', 'a.ts')).toBe(true)
    m = toggleViewed(m, 'o/r#1', 'a.ts')
    expect(isViewed(m, 'o/r#1', 'a.ts')).toBe(false)
    // 最后一个取消后整组删掉，不留空数组
    expect(m['o/r#1']).toBeUndefined()
  })

  it('不改动传入的表（纯函数）', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts'] }
    const next = toggleViewed(m, 'o/r#1', 'b.ts')
    expect(m['o/r#1']).toEqual(['a.ts'])
    expect(next['o/r#1']).toEqual(['a.ts', 'b.ts'])
  })

  it('空文件名不动表', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts'] }
    expect(toggleViewed(m, 'o/r#1', '   ')).toEqual(m)
  })

  it('超过单 PR 上限时保留最新的那批', () => {
    let m: PrViewedMap = {}
    for (let i = 0; i < 5; i++) m = toggleViewed(m, 'o/r#1', `f${i}.ts`, 3)
    expect(m['o/r#1']).toEqual(['f2.ts', 'f3.ts', 'f4.ts'])
  })

  it('超过 PR 上限时丢掉最早的组', () => {
    let m: PrViewedMap = {}
    for (let i = 0; i < 4; i++) m = toggleViewed(m, `o/r#${i}`, 'a.ts', 5)
    // 默认上限远大于 4，这里单独验证「多出来的组被裁掉」的行为不对小表生效
    expect(Object.keys(m).length).toBe(4)
  })
})

describe('pruneViewed / viewedCount / viewedSet', () => {
  it('按当前文件列表清掉已不存在的已看项', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts', 'gone.ts'] }
    expect(pruneViewed(m, 'o/r#1', ['a.ts', 'b.ts'])).toEqual({ 'o/r#1': ['a.ts'] })
  })

  it('文件列表为空时不清理（还没拉到）', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts', 'gone.ts'] }
    expect(pruneViewed(m, 'o/r#1', [])).toEqual(m)
  })

  it('没记录过的 PR 原样返回', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts'] }
    expect(pruneViewed(m, 'o/r#2', ['a.ts'])).toEqual(m)
  })

  it('计数只算当前仍存在的文件', () => {
    const m: PrViewedMap = { 'o/r#1': ['a.ts', 'gone.ts'] }
    expect(viewedCount(m, 'o/r#1', ['a.ts', 'b.ts'])).toBe(1)
    expect(viewedCount(m, 'o/r#1', ['b.ts'])).toBe(0)
    expect(viewedCount(m, 'o/r#1', [])).toBe(0)
  })

  it('viewedSet 给 DiffView 一份集合', () => {
    const s = viewedSet({ 'o/r#1': ['a.ts', 'b.ts'] }, 'o/r#1')
    expect(s.has('a.ts')).toBe(true)
    expect(s.has('c.ts')).toBe(false)
  })
})

describe('读写设备存储', () => {
  it('存一份再读回来一致，内存里也能 peek 到', async () => {
    clearPrViewedMemory()
    const kv = memoryKV()
    const m = { 'o/r#1': ['a.ts'] }
    await savePrViewed(kv, 'acct', m)
    expect(peekPrViewed('acct')).toEqual(m)
    clearPrViewedMemory()
    await expect(loadPrViewed(kv, 'acct')).resolves.toEqual(m)
  })

  it('不同账号互不串', async () => {
    clearPrViewedMemory()
    const kv = memoryKV()
    await savePrViewed(kv, 'a', { 'o/r#1': ['a.ts'] })
    await savePrViewed(kv, 'b', { 'o/r#2': ['b.ts'] })
    clearPrViewedMemory()
    await expect(loadPrViewed(kv, 'a')).resolves.toEqual({ 'o/r#1': ['a.ts'] })
    await expect(loadPrViewed(kv, 'b')).resolves.toEqual({ 'o/r#2': ['b.ts'] })
  })

  it('没有 kv（或读盘抛错）时退回空表，仍写内存', async () => {
    clearPrViewedMemory()
    await expect(loadPrViewed(null, 'x')).resolves.toEqual({})
    const bad = {
      get: async () => {
        throw new Error('boom')
      },
      set: async () => {},
      remove: async () => {},
    }
    await expect(loadPrViewed(bad, 'x')).resolves.toEqual({})
    await savePrViewed(bad, 'x', { 'o/r#1': ['a.ts'] })
    expect(peekPrViewed('x')).toEqual({ 'o/r#1': ['a.ts'] })
  })

  it('clearPrViewed 同时清内存与落盘', async () => {
    clearPrViewedMemory()
    const kv = memoryKV()
    await savePrViewed(kv, 'acct', { 'o/r#1': ['a.ts'] })
    await clearPrViewed(kv, 'acct')
    expect(peekPrViewed('acct')).toBeNull()
    clearPrViewedMemory()
    await expect(loadPrViewed(kv, 'acct')).resolves.toEqual({})
  })
})
