import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import { asArray } from '../as-array'
import { listBranches, listTags, sortBranches } from '../refs'
import { sortReleases } from '../releases'

/**
 * 「HTTP 200 但体不是 JSON」时 `safeJson` 会包成 `{ message }`，
 * 老代码 `data ?? []` 放行后，下游 `[...list]` 直接抛 TypeError。
 * 这里把「拿到什么都必须给出数组」钉死。
 */

/** 只回一个固定体，用来模拟代理限流页 / 镜像未实现 */
function stubClient(data: unknown) {
  const paths: string[] = []
  const client = {
    request: async (path: string) => {
      paths.push(path)
      return { data, rate: null, scopes: [], link: null }
    },
  } as unknown as ApiClient
  return { client, paths }
}

describe('asArray', () => {
  it('数组原样返回（同一个引用，调用方可能还要排序）', () => {
    const a = [1, 2, 3]
    expect(asArray(a)).toBe(a)
  })

  it('null / undefined / 对象 / 字符串 / 数字都当空列表', () => {
    expect(asArray(null)).toEqual([])
    expect(asArray(undefined)).toEqual([])
    expect(asArray({ message: 'rate limited by proxy' })).toEqual([])
    expect(asArray('{"a":1}')).toEqual([])
    expect(asArray(42)).toEqual([])
    expect(asArray({ 0: 'a', length: 1 })).toEqual([])
  })
})

describe('listBranches / listTags 对非数组响应兜底', () => {
  it('branches 回 {} 时给空数组，不交给 sortBranches 去展开', async () => {
    const { client } = stubClient({ message: 'rate limited by proxy' })
    const out = await listBranches(client, 'o', 'r')
    expect(out).toEqual([])
    // 老代码在这里会抛 TypeError: e is not iterable
    expect(() => sortBranches(out, 'main')).not.toThrow()
  })

  it('tags 回 {} 时给空数组', async () => {
    const { client } = stubClient({})
    expect(await listTags(client, 'o', 'r')).toEqual([])
  })

  it('正常数组照旧（不要顺手把内容吃掉）', async () => {
    const { client } = stubClient([
      { name: 'main', commit: { sha: '1' } },
      { name: 'dev', commit: { sha: '2' } },
    ])
    const out = await listBranches(client, 'o', 'r')
    expect(out.map((b) => b.name)).toEqual(['main', 'dev'])
  })
})

describe('sortReleases 的入参保护（调用方已用 asArray 包过）', () => {
  it('asArray 之后排序正常，空列表不抛', () => {
    expect(sortReleases(asArray({ message: 'oops' }))).toEqual([])
  })
})
