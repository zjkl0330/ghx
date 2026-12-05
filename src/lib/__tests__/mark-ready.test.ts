import { describe, expect, it } from 'vitest'
import { markReady } from '../pulls'

type Fail = { status?: number; draft?: boolean }

/** REST 的返回值可控；GraphQL 用一个可编程的桩，记录调用顺序 */
function fakeClient(opts: {
  rest?: Fail | 'ok'
  graphqlUrl?: string | null
  graphql?: (query: string, vars?: Record<string, unknown>) => { data: unknown; errors: { message?: string }[] }
}) {
  const calls: string[] = []
  const client = {
    graphqlUrl: opts.graphqlUrl === undefined ? 'https://api.github.com/graphql' : opts.graphqlUrl,
    request: async (path: string, init?: RequestInit) => {
      calls.push(`REST ${init?.method ?? 'GET'} ${path}`)
      const r = opts.rest ?? 'ok'
      if (r === 'ok') return { data: { draft: false }, rate: null, scopes: [], link: null }
      const err = new Error('rest failed') as Error & { status?: number }
      err.status = r.status
      throw err
    },
    graphql: async (query: string, vars?: Record<string, unknown>) => {
      calls.push(query.includes('mutation') ? 'GQL mutation' : 'GQL query')
      const res = opts.graphql?.(query, vars) ?? { data: null, errors: [] }
      return { data: res.data as never, errors: res.errors, rate: null }
    },
  }
  return { client, calls }
}

describe('草稿转可审阅', () => {
  it('REST 生效时不碰 GraphQL', async () => {
    const { client, calls } = fakeClient({ rest: 'ok' })
    await expect(markReady(client as never, 'o', 'r', 3)).resolves.toBe('rest')
    expect(calls).toEqual(['REST PATCH /repos/o/r/pulls/3'])
  })

  it('REST 返回 200 但仍是草稿（字段被代理吞掉）→ 继续走 GraphQL', async () => {
    const { client, calls } = fakeClient({
      rest: { draft: true },
      graphql: (q) =>
        q.includes('mutation')
          ? { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } }, errors: [] }
          : { data: { repository: { pullRequest: { id: 'PR_1' } } }, errors: [] },
    })
    await expect(markReady(client as never, 'o', 'r', 3)).resolves.toBe('graphql')
    expect(calls).toEqual([
      'REST PATCH /repos/o/r/pulls/3',
      'GQL query',
      'GQL mutation',
    ])
  })

  it('REST 422 时回退 GraphQL', async () => {
    const { client } = fakeClient({
      rest: { status: 422 },
      graphql: (q) =>
        q.includes('mutation')
          ? { data: { markPullRequestReadyForReview: { pullRequest: { isDraft: false } } }, errors: [] }
          : { data: { repository: { pullRequest: { id: 'PR_1' } } }, errors: [] },
    })
    await expect(markReady(client as never, 'o', 'r', 3)).resolves.toBe('graphql')
  })

  it('REST 403 直接抛出，不白跑一趟 GraphQL', async () => {
    const { client, calls } = fakeClient({ rest: { status: 403 } })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toMatchObject({ status: 403 })
    expect(calls).toEqual(['REST PATCH /repos/o/r/pulls/3'])
  })

  it('REST 404 同样直接抛，说明 PR 不存在而不是去查 GraphQL', async () => {
    const { client, calls } = fakeClient({ rest: { status: 404 } })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toMatchObject({ status: 404 })
    expect(calls).toHaveLength(1)
  })

  it('镜像线路没有 GraphQL：给出人话，而不是裸 404', async () => {
    const { client } = fakeClient({ rest: { status: 422 }, graphqlUrl: null })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toThrow(/不支持 GraphQL/)
  })

  it('GraphQL 查询本身报错时把原文带出来', async () => {
    const { client } = fakeClient({
      rest: { status: 422 },
      graphql: () => ({ data: null, errors: [{ message: 'Bad credentials' }] }),
    })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toThrow('Bad credentials')
  })

  it('查不到 PR 时明确说找不到', async () => {
    const { client } = fakeClient({
      rest: { status: 422 },
      graphql: () => ({ data: { repository: { pullRequest: null } }, errors: [] }),
    })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toThrow('找不到这个 PR')
  })

  it('mutation 报错时把原文带出来', async () => {
    const { client } = fakeClient({
      rest: { status: 422 },
      graphql: (q) =>
        q.includes('mutation')
          ? { data: null, errors: [{ message: 'Pull request is not a draft' }] }
          : { data: { repository: { pullRequest: { id: 'PR_1' } } }, errors: [] },
    })
    await expect(markReady(client as never, 'o', 'r', 3)).rejects.toThrow('Pull request is not a draft')
  })
})
