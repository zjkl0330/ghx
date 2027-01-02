import { describe, expect, it } from 'vitest'
import { buildBlameQuery, parseBlameResponse, queryBlame } from '../graphql'

function fakeClient(opts: {
  url?: string | null
  respond?: (query: string, variables?: Record<string, unknown>) => unknown
}) {
  const calls: { query: string; variables?: Record<string, unknown> }[] = []
  const client = {
    graphqlUrl: 'url' in opts ? (opts.url ?? null) : 'https://api.github.com/graphql',
    async graphql(query: string, variables?: Record<string, unknown>) {
      calls.push({ query, variables })
      return (opts.respond
        ? opts.respond(query, variables)
        : { data: {}, errors: [], rate: null }) as never
    },
  }
  return { client, calls }
}

/** 把 ranges 裹进 repository.object.blame 的形状里 */
function wrap(ranges: unknown[]) {
  return {
    data: {
      repository: {
        object: {
          blame: { ranges },
        },
      },
    },
    errors: [],
    rate: null,
  }
}

function range(over: Record<string, unknown> = {}) {
  return {
    startingLine: 1,
    endingLine: 5,
    age: 3,
    commit: {
      oid: 'abcdef1234567890abcdef1234567890abcdef12',
      messageHeadline: 'fix: 修一个边界',
      committedDate: '2026-01-01T00:00:00Z',
      author: { name: 'Alice', user: { login: 'alice' } },
    },
    ...over,
  }
}

describe('buildBlameQuery', () => {
  it('声明四个变量，查询用变量而不是拼字面量', () => {
    const q = buildBlameQuery()
    for (const v of ['$o: String!', '$n: String!', '$ref: String!', '$path: String!']) {
      expect(q).toContain(v)
    }
    expect(q).toContain('blame(path: $path)')
    expect(q).toContain('startingLine endingLine age')
    expect(q).toContain('author { name user { login } }')
    // 变量声明了就必须真的用上
    expect(q).toContain('owner: $o, name: $n')
    expect(q).toContain('object(expression: $ref)')
  })
})

describe('parseBlameResponse', () => {
  it('正常响应解析成范围数组', () => {
    const out = parseBlameResponse(wrap([range()]))
    expect(out).toEqual([
      {
        start: 1,
        end: 5,
        age: 3,
        sha: 'abcdef1234567890abcdef1234567890abcdef12',
        headline: 'fix: 修一个边界',
        author: 'alice',
        date: Date.parse('2026-01-01T00:00:00Z'),
      },
    ])
  })

  it('ranges 为空数组时返回空数组（确实没数据，不是拿不到）', () => {
    expect(parseBlameResponse(wrap([]))).toEqual([])
  })

  it('结构缺失返回 null，与空数组区分开', () => {
    expect(parseBlameResponse({ data: null })).toBeNull()
    expect(parseBlameResponse({ data: {} })).toBeNull()
    expect(parseBlameResponse({ data: { repository: {} } })).toBeNull()
    expect(parseBlameResponse({ data: { repository: { object: {} } } })).toBeNull()
    expect(parseBlameResponse({ data: { repository: { object: { blame: {} } } } })).toBeNull()
  })

  it('没有 user.login 时回落 author.name', () => {
    const out = parseBlameResponse(
      wrap([
        range({
          commit: {
            oid: 'aaa',
            messageHeadline: 'x',
            committedDate: '2026-01-01T00:00:00Z',
            author: { name: 'Bob', user: null },
          },
        }),
      ]),
    )
    expect(out?.[0].author).toBe('Bob')
  })

  it('author 整个缺失时给空串', () => {
    const out = parseBlameResponse(
      wrap([
        range({
          commit: { oid: 'aaa', messageHeadline: 'x', committedDate: '2026-01-01T00:00:00Z' },
        }),
      ]),
    )
    expect(out?.[0].author).toBe('')
  })

  it('age 越界钳到 1..10', () => {
    const out = parseBlameResponse(wrap([range({ age: 0 }), range({ age: 99 }), range({ age: -5 })]))
    expect(out?.map((r) => r.age)).toEqual([1, 10, 1])
  })

  it('age 缺失时按 5 处理', () => {
    const out = parseBlameResponse(wrap([range({ age: undefined })]))
    expect(out?.[0].age).toBe(5)
  })

  it('日期解析不出时给 0，而不是 NaN', () => {
    const out = parseBlameResponse(
      wrap([
        range({
          commit: { oid: 'aaa', messageHeadline: '', committedDate: '不是日期', author: { name: 'x' } },
        }),
      ]),
    )
    expect(out?.[0].date).toBe(0)
  })

  it('start < 1 或 end < start 的段直接丢掉', () => {
    const out = parseBlameResponse(
      wrap([range({ startingLine: 0 }), range({ startingLine: 5, endingLine: 3 }), range({ startingLine: 3, endingLine: 3 })]),
    )
    expect(out?.length).toBe(1)
    expect(out?.[0].start).toBe(3)
  })

  it('单条脏数据（不是对象 / 缺 commit）跳过，不拖垮整份', () => {
    const out = parseBlameResponse(
      wrap([null, 'x', { startingLine: 1, endingLine: 2 }, range()]),
    )
    expect(out?.length).toBe(1)
  })

  it('行号取整', () => {
    const out = parseBlameResponse(wrap([range({ startingLine: 1.7, endingLine: 5.2 })]))
    expect(out?.[0].start).toBe(2)
    expect(out?.[0].end).toBe(5)
  })
})

describe('queryBlame', () => {
  it('四个变量按名传过去，ref 为空时用 HEAD', async () => {
    const { client, calls } = fakeClient({ respond: () => wrap([range()]) })
    const out = await queryBlame(client, 'o', 'r', '', 'src/中文 路径.ts')
    expect(out?.length).toBe(1)
    expect(calls.length).toBe(1)
    expect(calls[0].variables).toEqual({ o: 'o', n: 'r', ref: 'HEAD', path: 'src/中文 路径.ts' })
  })

  it('graphqlUrl 为空时不发请求，直接 null', async () => {
    const { client, calls } = fakeClient({ url: null })
    expect(await queryBlame(client, 'o', 'r', 'main', 'a.ts')).toBeNull()
    expect(calls.length).toBe(0)
  })

  it('请求抛错返回 null（界面说拿不到，而不是空文件）', async () => {
    const client = {
      graphqlUrl: 'https://api.github.com/graphql',
      async graphql(): Promise<never> {
        throw new Error('boom')
      },
    }
    expect(await queryBlame(client, 'o', 'r', 'main', 'a.ts')).toBeNull()
  })
})
