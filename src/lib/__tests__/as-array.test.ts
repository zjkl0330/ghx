import { describe, expect, it } from 'vitest'
import { GitHubClient, type ApiClient } from '../api'
import { asArray, isNotAList, isNotAListError, requireArray } from '../as-array'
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

/**
 * requireArray：v1.9.0 起，首页 / 星标 / 复刻 / 发行版 / star 名单五个「一进来就该有内容」
 * 的列表端点不再静默给空列表 —— `{}` 会被读成「你的账号是空的」，用户去改令牌也修不好。
 * 这里钉住三条：非数组抛人话、空响应仍是空列表、数组原样放行。
 */
describe('requireArray', () => {
  it('数组原样返回（同一引用）', () => {
    const a = [{ id: 1 }]
    expect(requireArray(a, '/x')).toBe(a)
  })

  it('null / undefined 当「真没有」，给空列表而不是报错', () => {
    expect(requireArray(null, '/x')).toEqual([])
    expect(requireArray(undefined, '/x')).toEqual([])
  })

  it('对象 / 字符串 / 数字抛 NotAListError，文案里带路径与「不是列表」', () => {
    for (const bad of [{ message: 'rate limited' }, 'oops', 42]) {
      let err: unknown
      try {
        requireArray(bad, '/user/repos')
      } catch (e) {
        err = e
      }
      expect(isNotAListError(err)).toBe(true)
      expect((err as Error).message).toContain('不是列表')
      expect((err as Error).message).toContain('/user/repos')
    }
  })

  it('isNotAList：只管「有值但不是数组」', () => {
    expect(isNotAList({})).toBe(true)
    expect(isNotAList([])).toBe(false)
    expect(isNotAList(null)).toBe(false)
    expect(isNotAList(undefined)).toBe(false)
  })
})

describe('列表端点对非数组响应的语义（走真实 GitHubClient）', () => {
  /** 只接两层：构造时注入 fetch，第二个参数是 Response 的模拟 */
  function clientWith(body: unknown) {
    const fetchImpl = (async () =>
      new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch
    return new GitHubClient({ token: 't', fetchImpl })
  }

  const cases: [string, (c: GitHubClient) => Promise<unknown>][] = [
    ['/user/repos', (c) => c.listRepos(1, 30, true)],
    ['/user/starred', (c) => c.listStarred(1, 50, true)],
    ['/forks', (c) => c.listForks('o', 'r', 1, 30, true)],
    ['/releases', (c) => c.listReleases('o', 'r', 1, 20, true)],
    ['/stargazers', (c) => c.listStargazers('o', 'r')],
  ]

  for (const [name, call] of cases) {
    it(`${name} 回 200 + 对象时抛「不是列表」，而不是把 TypeError 交给界面`, async () => {
      const c = clientWith({ message: 'Please wait a few minutes before you try again.' })
      let err: unknown
      try {
        await call(c)
      } catch (e) {
        err = e
      }
      expect(isNotAListError(err)).toBe(true)
      // 退回旧写法 `(data ?? []).map(...)` 时这里会拿到 undefined，断言变红
      expect((err as Error).message).toContain('不是列表')
    })
  }

  it('回真数组时内容不允许被吃掉', async () => {
    const c = clientWith([
      { id: 1, name: 'ghx', full_name: 'zjkl/ghx', owner: { login: 'zjkl' }, private: false },
    ])
    const { data } = await c.listRepos(1, 30, true)
    expect(data.map((r) => r.full_name)).toEqual(['zjkl/ghx'])
  })
})
