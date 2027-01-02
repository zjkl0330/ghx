import { createServer } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { GitHubClient, GitHubError, NetworkError, RateLimitError, describeError, isNetworkError } from '../api'

function mockFetch(status: number, body: unknown, headers: Record<string, string> = {}) {
  return vi.fn(async () =>
    new Response(body === null ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    }),
  ) as unknown as typeof fetch
}

describe('describeError', () => {
  it('401 提示重新导入', () => {
    expect(describeError(401, {})).toContain('令牌无效')
  })
  it('403 区分限流与权限', () => {
    expect(describeError(403, { message: 'API rate limit exceeded' })).toContain('限流')
    expect(describeError(403, { message: 'Resource not accessible' })).toContain('权限不足')
  })
  it('422 不再一口咬定是组织策略', () => {
    const text = describeError(422, { message: 'Validation Failed' })
    // 建仓库时可能是组织策略，热门页只读搜索报 422 时就不是 —— 文案要两头都留
    expect(text).toContain('组织策略')
    expect(text).toContain('参数')
    expect(text).toContain('422')
  })
  it('5xx 归为服务异常', () => {
    expect(describeError(502, {})).toContain('服务异常')
  })
})

describe('GitHubClient', () => {
  it('解析限流头与 scopes', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(
        200,
        { login: 'zjkl' },
        { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': '1800000000', 'x-oauth-scopes': 'repo, workflow' },
      ),
    })
    const res = await client.whoami()
    expect(res.data.login).toBe('zjkl')
    expect(res.rate).toEqual({ limit: 5000, remaining: 4999, reset: 1800000000 })
    expect(client.scopes).toEqual(['repo', 'workflow'])
  })

  it('读取令牌过期时间响应头并转成 ISO', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(200, { login: 'zjkl' }, {
        'github-authentication-token-expiration': '2027-01-01 08:30:00 UTC',
      }),
    })
    expect(client.tokenExpiresAt).toBeNull()
    await client.whoami()
    expect(client.tokenExpiresAt).toBe('2027-01-01T08:30:00Z')
  })

  it('没有过期头时保持 null，不当成「永不过期」也清掉旧值', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: mockFetch(200, { login: 'zjkl' }) })
    await client.whoami()
    expect(client.tokenExpiresAt).toBeNull()
  })

  it('403 且配额耗尽时抛 RateLimitError', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(
        403,
        { message: 'API rate limit exceeded' },
        { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1800000000' },
      ),
    })
    await expect(client.whoami()).rejects.toBeInstanceOf(RateLimitError)
  })

  it('401 抛 GitHubError 且带状态码', async () => {
    const client = new GitHubClient({ token: 'bad', fetchImpl: mockFetch(401, { message: 'Bad credentials' }) })
    await expect(client.whoami()).rejects.toMatchObject({ status: 401 })
    await expect(client.whoami()).rejects.toBeInstanceOf(GitHubError)
  })

  it('204 返回 null 而不是解析失败', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: mockFetch(204, null) })
    const res = await client.request<null>('/repos/a/b', { method: 'DELETE' })
    expect(res.data).toBeNull()
  })

  it('非 JSON 响应不会抛解析异常，而是归类为错误消息', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: vi.fn(async () => new Response('<html>gateway</html>', { status: 502 })) as unknown as typeof fetch,
    })
    await expect(client.whoami()).rejects.toMatchObject({ status: 502 })
  })

  it('baseUrl 去掉尾部斜杠并拼接路径', async () => {
    const fn = mockFetch(200, { login: 'x' })
    const client = new GitHubClient({ token: 't', baseUrl: 'https://gh.example.com/api/', fetchImpl: fn })
    await client.whoami()
    const url = (fn as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]
    expect(url).toBe('https://gh.example.com/api/user')
  })

  it('设置可见度使用 PATCH 且带 visibility 字段', async () => {
    const fn = mockFetch(200, { full_name: 'a/b', visibility: 'private' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.setVisibility('a', 'b', 'private')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[1].method).toBe('PATCH')
    expect(JSON.parse(call[1].body as string)).toEqual({ visibility: 'private' })
  })

  it('星标列表把 owner 对象归一化成字符串', async () => {
    const fn = mockFetch(200, [
      { id: 1, name: 'ghx', full_name: 'zjkl/ghx', owner: { login: 'zjkl' }, private: false },
    ])
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const { data } = await client.listStarred()
    expect(data[0].owner).toBe('zjkl')
    const url = (fn as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]
    expect(url).toContain('/user/starred?')
    expect(url).toContain('sort=created')
  })

  it('触发工作流走 dispatches，只带 ref', async () => {
    const fn = mockFetch(204, null)
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.dispatchWorkflow('a', 'b', 7, 'main')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toContain('/repos/a/b/actions/workflows/7/dispatches')
    expect(call[1].method).toBe('POST')
    expect(JSON.parse(call[1].body as string)).toEqual({ ref: 'main' })
  })

  it('启停工作流用 PUT 到 enable/disable', async () => {
    const fn = mockFetch(204, null)
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.setWorkflowEnabled('a', 'b', 7, false)
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toContain('/actions/workflows/7/disable')
    expect(call[1].method).toBe('PUT')
  })

  it('运行列表可限定工作流并带上每页条数', async () => {
    const fn = mockFetch(200, { total_count: 0, workflow_runs: [] })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.listRuns('a', 'b', { workflowId: 7, perPage: 5 })
    const url = (fn as unknown as { mock: { calls: [string][] } }).mock.calls[0][0]
    expect(url).toContain('/actions/workflows/7/runs?')
    expect(url).toContain('per_page=5')
  })

  it('新建发行版把标签与预发行标记写进请求体', async () => {
    const fn = mockFetch(201, { id: 1, tag_name: 'v1.0.0' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.createRelease('a', 'b', { tag: 'v1.0.0', title: '首个版本', prerelease: true, target: 'main' })
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    const body = JSON.parse(call[1].body as string)
    expect(body).toMatchObject({
      tag_name: 'v1.0.0',
      name: '首个版本',
      prerelease: true,
      target_commitish: 'main',
      draft: false,
    })
  })

  it('复刻走 POST /forks', async () => {
    const fn = mockFetch(202, { id: 2, name: 'ghx', owner: { login: 'me' } })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const { data } = await client.createFork('a', 'b')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/repos/a/b/forks')
    expect(call[1].method).toBe('POST')
    expect(data?.owner).toBe('me')
  })
})

describe('工作流错误翻译', () => {
  it('422 缺 workflow_dispatch 时给明确提示', () => {
    expect(describeError(422, { message: "Workflow does not have 'workflow_dispatch' trigger" })).toContain(
      'workflow_dispatch',
    )
  })

  it('409 指向停用或状态冲突', () => {
    expect(describeError(409, { message: 'Conflict' }).length).toBeGreaterThan(0)
    expect(describeError(409, { message: 'Conflict' })).toContain('冲突')
  })

  it('同步上游有冲突时给出手动解决的提示', () => {
    const text = describeError(409, { message: 'Merge conflict: cannot merge upstream' })
    expect(text).toContain('冲突')
    expect(text).toContain('手动')
  })

  it('422 的 merge/upstream 原因指向无法同步', () => {
    const text = describeError(422, { message: 'Unable to merge upstream' })
    expect(text).toContain('同步上游')
  })
})

describe('mergeUpstream', () => {
  it('POST /merge-upstream，body 只带 fork 里要更新的分支名', async () => {
    const fn = mockFetch(200, {
      message: 'Successfully fetched and fast-forwarded from upstream up:main',
      merge_type: 'fast-forward',
      base_branch: 'up:main',
    })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const { data } = await client.mergeUpstream('me', 'fork', 'main')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/repos/me/fork/merge-upstream')
    expect(call[1].method).toBe('POST')
    expect(JSON.parse(call[1].body as string)).toEqual({ branch: 'main' })
    expect(data?.merge_type).toBe('fast-forward')
    expect(data?.base_branch).toBe('up:main')
  })

  it('409 抛 GitHubError 且带冲突文案', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(409, { message: 'Merge conflict' }),
    })
    const err = await client.mergeUpstream('me', 'fork', 'main').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubError)
    expect((err as Error).message).toContain('冲突')
  })

  it('422 抛 GitHubError', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(422, { message: 'Unable to merge upstream' }),
    })
    const err = await client.mergeUpstream('me', 'fork', 'main').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubError)
    expect((err as Error).message).toContain('同步上游')
  })

  it('非默认分支也能传，路径与 body 保持分支名原样', async () => {
    const fn = mockFetch(200, { merge_type: 'merge', base_branch: 'up:feature/x' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.mergeUpstream('me', 'fork', 'feature/x')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/repos/me/fork/merge-upstream')
    expect(JSON.parse(call[1].body as string)).toEqual({ branch: 'feature/x' })
  })
})

describe('listStarred / listForks 返回分页 link', () => {
  it('listStarred 把 Link 头解析结果带回来', async () => {
    const fn = mockFetch(200, [], {
      link: '<https://api.github.com/user/starred?page=2&per_page=50>; rel="next"',
    })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const res = await client.listStarred(1, 50, true)
    expect(res.link?.next).toContain('page=2')
    expect(res.link?.last).toBeNull()
  })

  it('listForks 把 Link 头解析结果带回来', async () => {
    const fn = mockFetch(200, [{ id: 1, name: 'a', full_name: 'me/a', owner: { login: 'me' } }], {
      link: '<https://api.github.com/repos/o/a/forks?page=2>; rel="next"',
    })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const res = await client.listForks('o', 'a', 1, 30, true)
    expect(res.link?.next).toContain('page=2')
    expect(res.data).toHaveLength(1)
  })
})

describe('fastForwardBranch', () => {
  it('PATCH git refs，body 带 sha 且 force 恒为 false', async () => {
    const fn = mockFetch(200, { object: { sha: 'abc123' } })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const { data } = await client.fastForwardBranch('o', 'r', 'feature/x', 'abc123')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/repos/o/r/git/refs/heads/feature/x')
    expect(call[1].method).toBe('PATCH')
    expect(JSON.parse(call[1].body as string)).toEqual({ sha: 'abc123', force: false })
    expect(data?.object?.sha).toBe('abc123')
  })

  it('非快进被拒时翻成可操作中文并保留状态码', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(422, { message: 'Update is not a fast forward' }),
    })
    const err = await client.fastForwardBranch('o', 'r', 'main', 'abc').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubError)
    expect((err as Error).message).toContain('不能快进')
    expect((err as GitHubError).status).toBe(422)
  })

  it('受保护分支给出保护提示', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(422, { message: 'Cannot update protected branch' }),
    })
    const err = await client.fastForwardBranch('o', 'r', 'main', 'abc').catch((e: unknown) => e)
    expect((err as Error).message).toContain('受保护')
  })

  it('未识别的原始错误保留请求层原文案，不重新包装', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(500, { message: 'boom unexpected' }),
    })
    const err = await client.fastForwardBranch('o', 'r', 'main', 'abc').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(GitHubError)
    expect((err as Error).message).toBe('GitHub 服务异常，稍后重试')
    expect((err as GitHubError).status).toBe(500)
  })
})

describe('mergeBranch', () => {
  it('POST /merges，body 带 base/head', async () => {
    const fn = mockFetch(201, { sha: 'm1', message: 'merged' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const { data } = await client.mergeBranch('o', 'r', 'main', 'feature/x')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/repos/o/r/merges')
    expect(call[1].method).toBe('POST')
    expect(JSON.parse(call[1].body as string)).toEqual({ base: 'main', head: 'feature/x' })
    expect(data?.sha).toBe('m1')
  })

  it('204 无内容（已是最新）返回 null', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: mockFetch(204, null) })
    const { data } = await client.mergeBranch('o', 'r', 'main', 'feature')
    expect(data).toBeNull()
  })
})

describe('请求缓存', () => {
  const repo = {
    id: 1,
    name: 'a',
    full_name: 'o/a',
    owner: { login: 'o' },
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    stargazers_count: 1,
    forks_count: 0,
    pushed_at: '2026-11-01T00:00:00Z',
    default_branch: 'main',
  }

  function counted(body: unknown = repo) {
    return mockFetch(200, body) as unknown as { mock: { calls: unknown[] } } & typeof fetch
  }

  it('相同 GET 第二次不再发请求', async () => {
    const fn = counted()
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.repo('o', 'a')
    const second = await client.repo('o', 'a')
    expect(fn.mock.calls.length).toBe(1)
    // 命中缓存也要拿到正确数据
    expect(second.data.full_name).toBe('o/a')
  })

  it('fresh 为 true 时强制回源', async () => {
    const fn = counted()
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.repo('o', 'a')
    await client.repo('o', 'a', true)
    expect(fn.mock.calls.length).toBe(2)
  })

  it('不同路径各自缓存', async () => {
    const fn = counted()
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.repo('o', 'a')
    await client.repo('o', 'b')
    expect(fn.mock.calls.length).toBe(2)
  })

  it('写操作后同一路径会重新请求', async () => {
    const fn = counted()
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.repo('o', 'a')
    await client.setVisibility('o', 'a', 'private')
    await client.repo('o', 'a')
    // GET + PATCH + GET
    expect(fn.mock.calls.length).toBe(3)
  })

  it('清缓存后重新请求', async () => {
    const fn = counted()
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.repo('o', 'a')
    client.clearCache()
    await client.repo('o', 'a')
    expect(fn.mock.calls.length).toBe(2)
    expect(client.cacheSize).toBe(1)
  })

  it('失败响应不进缓存', async () => {
    const fn = mockFetch(404, { message: 'Not Found' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await expect(client.repo('o', 'a')).rejects.toBeInstanceOf(GitHubError)
    await expect(client.repo('o', 'a')).rejects.toBeInstanceOf(GitHubError)
    expect((fn as unknown as { mock: { calls: unknown[] } }).mock.calls.length).toBe(2)
  })

  it('star 之后星标列表会失效', async () => {
    const fn = counted([])
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.listStarred()
    await client.listStarred()
    expect(fn.mock.calls.length).toBe(1)
    await client.setStarred('o', 'a', true)
    await client.listStarred()
    expect(fn.mock.calls.length).toBe(3)
  })

  it('搜索按最佳匹配时不带 sort 参数，交给 GitHub 相关性排序', async () => {
    const fn = counted({ total_count: 1, incomplete_results: false, items: [repo] })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.searchRepos('docker', { sort: 'best' })
    const url = String((fn.mock.calls[0] as unknown[])[0])
    expect(url).toContain('/search/repositories')
    expect(url).toContain('q=docker')
    expect(url).not.toContain('sort=')
  })

  it('搜索指定排序时带上 sort 与 order', async () => {
    const fn = counted({ total_count: 1, incomplete_results: false, items: [repo] })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await client.searchRepos('docker', { sort: 'updated' })
    const url = String((fn.mock.calls[0] as unknown[])[0])
    expect(url).toContain('sort=updated')
    expect(url).toContain('order=desc')
  })

  it('搜索接口走自己的路径键', async () => {
    const fn = counted({ total_count: 1, incomplete_results: false, items: [repo] })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const res = await client.searchRepos('created:>=2026-11-01')
    expect(res.data[0].owner).toBe('o')
    expect(res.total).toBe(1)
  })
})

describe('README', () => {
  const b64 = (s: string) => Buffer.from(s, 'utf-8').toString('base64')

  it('解码 base64 内容，中文不乱码', async () => {
    const fn = mockFetch(200, {
      name: 'README.md',
      path: 'README.md',
      size: 10,
      encoding: 'base64',
      content: `${b64('# 标题\n\n中文说明')}\n`,
    })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    const res = await client.readme('o', 'a')
    expect(res.data?.text).toContain('中文说明')
    expect(res.data?.name).toBe('README.md')
  })

  it('没有 README 时返回 null 而不是抛错', async () => {
    const fn = mockFetch(404, { message: 'Not Found' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await expect(client.readme('o', 'a')).resolves.toEqual(
      expect.objectContaining({ data: null }),
    )
  })

  it('其他错误照常抛出', async () => {
    const fn = mockFetch(500, { message: 'boom' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    await expect(client.readme('o', 'a')).rejects.toBeInstanceOf(GitHubError)
  })
})

describe('Link 头与条件请求', () => {
  it('把 Link 头解析进 Page，next 能被调用方读到', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify([{ id: 1 }]), {
        status: 200,
        headers: { 'content-type': 'application/json', link: '<https://api.github.com/x?page=2>; rel="next"' },
      }),
    ) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f })
    const page = await client.request<{ id: number }[]>('/repos/a/b/issues')
    expect(page.link?.next).toContain('page=2')
  })

  it('304 复用本地缓存并标记 notModified', async () => {
    let call = 0
    const f = vi.fn(async () => {
      call += 1
      if (call === 1) {
        return new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { 'content-type': 'application/json', etag: 'W/"abc"' },
        })
      }
      return new Response(null, { status: 304 })
    }) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f })
    const first = await client.request<{ id: number }[]>('/notifications')
    expect(first.data).toEqual([{ id: 1 }])

    const second = await client.request<{ id: number }[]>('/notifications', {}, { conditional: true })
    expect(second.notModified).toBe(true)
    expect(second.data).toEqual([{ id: 1 }])
  })

  it('304 之前没缓存过时 data 为 null，不抛错', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: mockFetch(304, null) })
    const page = await client.request<null>('/notifications', {}, { conditional: true })
    expect(page.notModified).toBe(true)
    expect(page.data).toBe(null)
  })
})

describe('网络层失败', () => {
  /** 模拟浏览器 fetch 的原生拒绝：文案按内核不同 */
  function failFetch(msg = 'Failed to fetch') {
    return vi.fn(async () => {
      throw new TypeError(msg)
    }) as unknown as typeof fetch
  }

  it('原生 "Failed to fetch" 被翻译成中文，不透到界面', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: failFetch(), retryDelayMs: 0 })
    const err = await client.request('/user/repos').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(NetworkError)
    expect((err as Error).message).not.toMatch(/Failed to fetch/i)
    expect((err as Error).message).toContain('连不上 GitHub')
    expect((err as NetworkError).status).toBe(0)
  })

  it('GET 重试一次就能救回瞬时断网', async () => {
    let n = 0
    const f = vi.fn(async () => {
      n += 1
      if (n === 1) throw new TypeError('Failed to fetch')
      return new Response(JSON.stringify([{ id: 7 }]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    const page = await client.request<{ id: number }[]>('/user/repos')
    expect(page.data).toEqual([{ id: 7 }])
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('重试也失败时只发两次，不会一直打', async () => {
    const f = failFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(client.request('/user/repos')).rejects.toBeInstanceOf(NetworkError)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('写操作不重试：重复 POST 会建出重复资源', async () => {
    const f = failFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(
      client.request('/user/repos', { method: 'POST', body: '{}' }),
    ).rejects.toBeInstanceOf(NetworkError)
    expect(f).toHaveBeenCalledTimes(1)
  })

  /*
   * v1.8.1 用户报「点 star 会显示连不上 github」的根因。
   *
   * 204 本该没有 body，`watchBody` 的捷径是 `if (!res.body)`。但经代理 / Service Worker /
   * 部分 WebView 时，204 会带回来一个空的 ReadableStream —— 于是走到
   * `new Response(body, { status: 204 })`，规范禁止 null body status 带体，构造器抛
   * TypeError，被包成 NetworkError，界面就是「连不上 GitHub」。浏览正常（GET 有体），
   * 只有点 star（PUT 204）报错。
   */
  it('204 带空 stream 也必须当成功：不能拿它去重建 Response（v1.8.1 点 star 报连不上的根因）', async () => {
    /*
     * 不能直接 `new Response(stream, { status: 204 })` —— 构造器本身就抛（这正是 bug 的
     * 由来），在 Node 里连「造出这个坏响应」都做不到。所以用一个鸭子类型的 Response：
     * status 204 + 非 null 的 body，等同浏览器经代理或 WebView 拿到的那个形状。
     * 修复前 watchBody 会把它塞进 Response 构造器 → TypeError → NetworkError；
     * 修复后按 NULL_BODY_STATUS 直接放行。
     */
    const fakeRes = {
      status: 204,
      statusText: 'No Content',
      headers: new Headers(),
      body: new ReadableStream({ start: (c) => c.close() }),
    } as unknown as Response
    const f = vi.fn(async () => fakeRes) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    const page = await client.setStarred('o', 'r', true)
    expect(page.data).toBeNull()
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('star 的 PUT 抖一次就自愈：幂等写操作允许重试（v1.8.2 用户报「点 star 连不上」）', async () => {
    let n = 0
    const f = vi.fn(async () => {
      n += 1
      if (n === 1) throw new TypeError('Failed to fetch')
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(client.setStarred('o', 'r', true)).resolves.toBeTruthy()
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('取消 star 的 DELETE 同样重试', async () => {
    let n = 0
    const f = vi.fn(async () => {
      n += 1
      if (n === 1) throw new TypeError('Failed to fetch')
      return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(client.setStarred('o', 'r', false)).resolves.toBeTruthy()
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('star 两次都失败时只发两次，仍抛 NetworkError（不假装成功）', async () => {
    const f = failFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(client.setStarred('o', 'r', true)).rejects.toBeInstanceOf(NetworkError)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('别的写操作保持不重试：PATCH 改设置重发会出副作用', async () => {
    const f = failFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(
      client.request('/repos/o/r', { method: 'PATCH', body: '{}' }),
    ).rejects.toBeInstanceOf(NetworkError)
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('取消 star 拿到 404 当作「本来就没 star」，不是报错', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    const page = await client.setStarred('o', 'r', false)
    expect(page.data).toBeNull()
  })

  it('star（PUT）拿到 404 不能被吞掉：那是仓库不存在 / 无权限', async () => {
    const f = vi.fn(async () =>
      new Response(JSON.stringify({ message: 'Not Found' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      }),
    ) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    await expect(client.setStarred('o', 'r', true)).rejects.toBeInstanceOf(GitHubError)
  })

  it('AbortError 是主动取消，原样抛出且不重试', async () => {
    let n = 0
    const f = vi.fn(async () => {
      n += 1
      const e = new Error('aborted')
      e.name = 'AbortError'
      throw e
    }) as unknown as typeof fetch
    const client = new GitHubClient({ token: 't', fetchImpl: f, retryDelayMs: 0 })
    const err = await client.request('/user/repos').catch((e: unknown) => e)
    expect((err as Error).name).toBe('AbortError')
    expect(err).not.toBeInstanceOf(NetworkError)
    expect(n).toBe(1)
  })

  it('空令牌按匿名请求发，不带 Authorization', async () => {
    const fn = mockFetch(200, { items: [], total_count: 0 })
    const client = new GitHubClient({ token: '', fetchImpl: fn })
    expect(client.anonymous).toBe(true)
    await client.searchRepos('stars:>=1')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    const headers = call[1].headers as Record<string, string>
    // 曾经这里发的是 `Bearer `（空格后什么都没有），GitHub 直接 401 Bad credentials，
    // 于是没导入令牌时热门页一片空白。匿名必须彻底不带头。
    expect(headers.Authorization).toBeUndefined()
    expect(headers.Accept).toBe('application/vnd.github+json')
  })

  it('空白令牌同样按匿名处理', () => {
    const client = new GitHubClient({ token: '   ' })
    expect(client.anonymous).toBe(true)
    expect(client.authToken).toBe('')
  })

  it('有令牌时照常带上 Bearer', async () => {
    const fn = mockFetch(200, { login: 'x' })
    const client = new GitHubClient({ token: 't', fetchImpl: fn })
    expect(client.anonymous).toBe(false)
    await client.whoami()
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect((call[1].headers as Record<string, string>).Authorization).toBe('Bearer t')
  })

  it('isNetworkError 认得各内核与 Node 的文案', () => {
    expect(isNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkError(new TypeError('Load failed'))).toBe(true)
    expect(isNetworkError(new TypeError('fetch failed'))).toBe(true)
    expect(isNetworkError(new Error('ECONNREFUSED 127.0.0.1:7890'))).toBe(true)
    expect(isNetworkError(new GitHubError('仓库不存在', 404))).toBe(false)
    expect(isNetworkError(null)).toBe(false)
  })

  it('断网时文案更肯定', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: failFetch(), retryDelayMs: 0 })
    vi.stubGlobal('navigator', { onLine: false })
    try {
      const err = await client.request('/user').catch((e: unknown) => e)
      expect((err as Error).message).toContain('离线')
      expect((err as NetworkError).offline).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('镜像线路没有 /graphql，graphqlUrl 返回 null 让上层回落', () => {
    const mirror = new GitHubClient({ token: 't', baseUrl: 'https://gh.example.com' })
    expect(mirror.graphqlUrl).toBeNull()
    const official = new GitHubClient({ token: 't' })
    expect(official.graphqlUrl).toBe('https://api.github.com/graphql')
  })

  it('graphql 发 POST，带令牌与 JSON 类型', async () => {
    const fn = mockFetch(200, { data: { viewer: { login: 'x' } }, errors: [] })
    const client = new GitHubClient({ token: 'abc', fetchImpl: fn })
    const res = await client.graphql('query { viewer { login } }')
    expect(res.data).toEqual({ viewer: { login: 'x' } })
    expect(res.errors).toEqual([])
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    expect(call[0]).toBe('https://api.github.com/graphql')
    expect((call[1] as RequestInit).method).toBe('POST')
    const headers = (call[1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBe('Bearer abc')
    expect(headers['Content-Type']).toBe('application/json')
    expect(String((call[1] as RequestInit).body)).toContain('viewer')
  })

  it('200 带 errors 原样交回，不当成失败抛出去', async () => {
    const fn = mockFetch(200, {
      data: { r0: null },
      errors: [{ type: 'NOT_FOUND', path: ['r0'], message: 'Could not resolve' }],
    })
    const client = new GitHubClient({ token: 'abc', fetchImpl: fn })
    const res = await client.graphql('query { r0: repository(owner: "a", name: "b") { id } }')
    expect(res.data).toEqual({ r0: null })
    expect(res.errors[0].type).toBe('NOT_FOUND')
  })

  it('匿名客户端不带 Authorization，走匿名额度', async () => {
    const fn = mockFetch(200, { data: {} })
    const client = new GitHubClient({ token: '', fetchImpl: fn })
    await client.graphql('query { rateLimit { limit } }')
    const call = (fn as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls[0]
    const headers = (call[1] as RequestInit).headers as Record<string, string>
    expect(headers.Authorization).toBeUndefined()
  })

  it('镜像站调 graphql 直接报错，不会打到不存在的端点', async () => {
    const client = new GitHubClient({ token: 't', baseUrl: 'https://gh.example.com' })
    const err = await client.graphql('query { viewer { login } }').catch((e: unknown) => e)
    expect((err as GitHubError).message).toContain('GraphQL')
  })

  it('GraphQL 也认 403 限流', async () => {
    const client = new GitHubClient({
      token: 't',
      fetchImpl: mockFetch(403, { message: 'API rate limit exceeded' }, {
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': '1800000000',
      }),
    })
    const err = await client.graphql('query { viewer { login } }').catch((e: unknown) => e)
    expect(err).toBeInstanceOf(RateLimitError)
  })
})

describe('star 名单 / 上游对比 / 最新发行版', () => {
  /** 记录请求 URL，顺便固定响应 */
  function spyClient(body: unknown, status = 200) {
    const seen: string[] = []
    const f = (async (url: string) => {
      seen.push(String(url))
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
    return { client: new GitHubClient({ token: 't', fetchImpl: f }), seen }
  }

  it('listStargazers 带分页参数，返回用户数组', async () => {
    const { client, seen } = spyClient([{ login: 'a' }, { login: 'b' }])
    const { data } = await client.listStargazers('me', 'repo', 2, 40)
    expect(data.map((u) => u.login)).toEqual(['a', 'b'])
    expect(seen[0]).toContain('/repos/me/repo/stargazers?')
    expect(seen[0]).toContain('per_page=40')
    expect(seen[0]).toContain('page=2')
  })

  it('compareUpstream 用 owner:branch 语法，冒号保留、斜杠编码', async () => {
    const { client, seen } = spyClient({ status: 'behind', ahead_by: 0, behind_by: 3, total_commits: 3 })
    const { data } = await client.compareUpstream('me', 'fork', 'up', 'main', 'feature/x')
    expect(data.behind_by).toBe(3)
    expect(seen[0]).toContain('/repos/me/fork/compare/up:main...me:feature%2Fx')
  })

  it('latestRelease 遇到 404 当成「没有发行版」，不抛异常', async () => {
    const { client } = spyClient({ message: 'Not Found' }, 404)
    const { data } = await client.latestRelease('up', 'up')
    expect(data).toBeNull()
  })

  it('latestRelease 有发行版时返回 tag', async () => {
    const { client } = spyClient({ tag_name: 'v2.1.0', name: 'v2.1.0' })
    const { data } = await client.latestRelease('up', 'up')
    expect(data?.tag_name).toBe('v2.1.0')
  })

  it('latestRelease 遇到 500 照抛，不能把故障当成「没有」', async () => {
    const { client } = spyClient({ message: 'boom' }, 500)
    await expect(client.latestRelease('up', 'up')).rejects.toBeInstanceOf(GitHubError)
  })
})

describe('请求超时', () => {
  /** 模拟「连着酒店的 Wi-Fi，包发得出去回不来」：永不 resolve，只在被 abort 时 reject */
  function hangFetch() {
    const calls: { aborted: boolean }[] = []
    const fn = ((_u: string, init?: RequestInit) =>
      new Promise<Response>((_res, rej) => {
        const rec = { aborted: false }
        calls.push(rec)
        init?.signal?.addEventListener('abort', () => {
          rec.aborted = true
          rej(new DOMException('aborted', 'AbortError'))
        })
      })) as unknown as typeof fetch
    return { fn, calls }
  }

  it('挂死的请求到点就结束，不会永远停在骨架屏', async () => {
    const { fn } = hangFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: fn, retryDelayMs: 0, timeoutMs: 40 })
    const t0 = Date.now()
    const err = await client.request('/user').then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(NetworkError)
    // 两次尝试 × 40ms，加减一点调度余量
    expect(Date.now() - t0).toBeLessThan(500)
  })

  it('响应头到了、body 不再来，也按超时收口（不只兜住建连阶段）', async () => {
    // fetch 在响应头到达时 resolve，res.text() 才搬数据。这里让服务端发完头就停手，
    // 复现「代理半死 / 中间设备劫持」：不修就是永远停在骨架屏。
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.write('{"login":')
      // 故意不 end
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
    const port = (server.address() as { port: number }).port
    const client = new GitHubClient({
      token: 't',
      baseUrl: `http://127.0.0.1:${port}`,
      timeoutMs: 60,
      retryDelayMs: 0,
    })
    const t0 = Date.now()
    const err = await client.whoami().then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(NetworkError)
    expect(Date.now() - t0).toBeLessThan(1_000)
    server.closeAllConnections()
    server.close()
  })

  it('超时后重试一次，第二次仍挂死才报错', async () => {
    const { fn, calls } = hangFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: fn, retryDelayMs: 0, timeoutMs: 30 })
    await expect(client.request('/user')).rejects.toBeInstanceOf(NetworkError)
    expect(calls).toHaveLength(2)
    // 每次都得真的掐断，不能只把 Promise 丢掉留一个僵尸连接
    expect(calls.every((c) => c.aborted)).toBe(true)
  })

  it('写请求不重试，但同样受超时保护', async () => {
    const { fn, calls } = hangFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: fn, retryDelayMs: 0, timeoutMs: 30 })
    await expect(client.request('/repos/a/b/issues', { method: 'POST', body: '{}' })).rejects.toBeInstanceOf(
      NetworkError,
    )
    expect(calls).toHaveLength(1)
  })

  it('调用方自己取消时原样抛 AbortError，不伪装成网络错误', async () => {
    const { fn } = hangFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: fn, retryDelayMs: 0, timeoutMs: 5_000 })
    const ctrl = new AbortController()
    const p = client.request('/user', { signal: ctrl.signal })
    ctrl.abort()
    const err = await p.then(
      () => null,
      (e: unknown) => e,
    )
    expect((err as Error)?.name).toBe('AbortError')
  })

  it('调用方已取消的请求根本不发出去', async () => {
    const { fn, calls } = hangFetch()
    const client = new GitHubClient({ token: 't', fetchImpl: fn, retryDelayMs: 0, timeoutMs: 5_000 })
    const ctrl = new AbortController()
    ctrl.abort()
    await expect(client.request('/user', { signal: ctrl.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toHaveLength(0)
  })

  it('正常请求不受超时影响，计时器会清掉', async () => {
    const client = new GitHubClient({ token: 't', fetchImpl: mockFetch(200, { login: 'zjkl' }), timeoutMs: 20 })
    const { data } = await client.request<{ login: string }>('/user')
    expect(data.login).toBe('zjkl')
  })
})

describe('匿名优先：公开只读不花令牌', () => {
  /** 记账用的 fetch：记下每次请求带的 Authorization */
  function recorder(log: string[], status = 200, body: unknown = { id: 1 }) {
    return vi.fn(async (_url: string, init?: RequestInit) => {
      const h = (init?.headers ?? {}) as Record<string, string>
      log.push(h.Authorization ?? '(anon)')
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      })
    }) as unknown as typeof fetch
  }

  it('公开仓库元信息走匿名，不消耗令牌额度', async () => {
    const log: string[] = []
    const anon = new GitHubClient({ token: '', fetchImpl: recorder(log) })
    const client = new GitHubClient({ token: 't', tokenId: 'me', anonClient: anon, fetchImpl: recorder(log) })
    await client.request('/repos/a/b')
    expect(log).toEqual(['(anon)'])
  })

  it('跟人走的 /user 仍然带令牌', async () => {
    const log: string[] = []
    const anon = new GitHubClient({ token: '', fetchImpl: recorder(log) })
    const client = new GitHubClient({ token: 't', tokenId: 'me', anonClient: anon, fetchImpl: recorder(log) })
    await client.request('/user')
    expect(log).toEqual(['Bearer t'])
  })

  it('匿名 404（私有仓库）自动换令牌重发，结果照常返回', async () => {
    const log: string[] = []
    const anon = new GitHubClient({
      token: '',
      fetchImpl: (async (_u: string, init?: RequestInit) => {
        log.push(((init?.headers ?? {}) as Record<string, string>).Authorization ?? '(anon)')
        return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 })
      }) as unknown as typeof fetch,
    })
    const client = new GitHubClient({
      token: 't',
      tokenId: 'me',
      anonClient: anon,
      fetchImpl: recorder(log),
    })
    const page = await client.request<{ id: number }>('/repos/a/private')
    expect(page.data).toEqual({ id: 1 })
    expect(log).toEqual(['(anon)', 'Bearer t'])
  })

  it('匿名 403（要求登录）同样换令牌', async () => {
    const log: string[] = []
    const anon = new GitHubClient({
      token: '',
      fetchImpl: (async (_u: string, init?: RequestInit) => {
        log.push(((init?.headers ?? {}) as Record<string, string>).Authorization ?? '(anon)')
        return new Response('{}', { status: 403 })
      }) as unknown as typeof fetch,
    })
    const client = new GitHubClient({ token: 't', tokenId: 'me', anonClient: anon, fetchImpl: recorder(log) })
    await client.request('/repos/a/b')
    expect(log).toEqual(['(anon)', 'Bearer t'])
  })

  it('5xx 不换令牌：换谁发都一样，报错照旧', async () => {
    const log: string[] = []
    const anon = new GitHubClient({
      token: '',
      fetchImpl: (async (_u: string, init?: RequestInit) => {
        log.push(((init?.headers ?? {}) as Record<string, string>).Authorization ?? '(anon)')
        return new Response('{}', { status: 502 })
      }) as unknown as typeof fetch,
    })
    const client = new GitHubClient({ token: 't', tokenId: 'me', anonClient: anon, fetchImpl: recorder(log) })
    await expect(client.request('/repos/a/b')).rejects.toBeInstanceOf(GitHubError)
    expect(log).toEqual(['(anon)'])
  })

  it('匿名通道网络层就挂了，不把一次失败记成两次', async () => {
    const log: string[] = []
    const anon = new GitHubClient({
      token: '',
      retryDelayMs: 0,
      fetchImpl: (async () => {
        log.push('anon')
        throw new TypeError('Failed to fetch')
      }) as unknown as typeof fetch,
    })
    const client = new GitHubClient({ token: 't', tokenId: 'me', anonClient: anon, fetchImpl: recorder(log) })
    await expect(client.request('/repos/a/b')).rejects.toBeInstanceOf(NetworkError)
    expect(log).toEqual(['anon', 'anon'])
  })

  it('没配匿名客户端时行为不变：全部带令牌', async () => {
    const log: string[] = []
    const client = new GitHubClient({ token: 't', tokenId: 'me', fetchImpl: recorder(log) })
    await client.request('/repos/a/b')
    expect(log).toEqual(['Bearer t'])
  })

  it('匿名与令牌的额度分开记', async () => {
    const anon = new GitHubClient({
      token: '',
      fetchImpl: (async () =>
        new Response('{"id":1}', {
          status: 200,
          headers: { 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '42' },
        })) as unknown as typeof fetch,
    })
    const client = new GitHubClient({
      token: 't',
      tokenId: 'me',
      anonClient: anon,
      fetchImpl: (async () =>
        new Response('{"login":"x"}', {
          status: 200,
          headers: { 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4990' },
        })) as unknown as typeof fetch,
    })
    await client.request('/repos/a/b')
    expect(client.quota.anon?.remaining).toBe(42)
    expect(client.quota.token).toBeNull()
    await client.request('/user')
    expect(client.quota.token?.remaining).toBe(4990)
    expect(client.quota.anon?.remaining).toBe(42)
  })
})

describe('落盘缓存接通到 request', () => {
  function kv() {
    const store: Record<string, string> = {}
    return {
      store,
      get: async (k: string) => store[k] ?? null,
      set: async (k: string, v: string) => {
        store[k] = v
      },
      remove: async (k: string) => {
        delete store[k]
      },
    }
  }

  it('内存空了之后从设备存储顶上，不再打网络', async () => {
    const f = mockFetch(200, { id: 7 })
    const k = kv()
    const c1 = new GitHubClient({ token: 't', tokenId: 'me', kv: k as never, fetchImpl: f })
    await c1.hydrate()
    await c1.request('/repos/a/b', {}, { fresh: true })
    await c1.flushCache()
    expect(Object.keys(k.store)).toContain('ghx.rc.v1.me')

    const f2 = mockFetch(200, { id: 99 })
    const c2 = new GitHubClient({ token: 't', tokenId: 'me', kv: k as never, fetchImpl: f2 })
    await c2.hydrate()
    const page = await c2.request<{ id: number }>('/repos/a/b')
    expect(page.data).toEqual({ id: 7 })
    expect(f2).not.toHaveBeenCalled()
  })

  it('私有接口不落盘', async () => {
    const k = kv()
    const c = new GitHubClient({ token: 't', tokenId: 'me', kv: k as never, fetchImpl: mockFetch(200, [{ id: 1 }]) })
    await c.hydrate()
    await c.request('/user/repos', {}, { fresh: true })
    await c.flushCache()
    const raw = k.store['ghx.rc.v1.me']
    expect(raw ?? '{}').not.toContain('/user/repos')
  })

  it('写操作把磁盘那份也清掉，避免冷启动读回旧数据', async () => {
    const k = kv()
    k.store['ghx.rc.v1.me'] = JSON.stringify({
      '/repos/a/b/releases': { at: Date.now(), value: [{ id: 1 }] },
      '/repos/a/b': { at: Date.now(), value: { id: 1 } },
    })
    const c = new GitHubClient({
      token: 't',
      tokenId: 'me',
      kv: k as never,
      fetchImpl: mockFetch(200, { id: 1 }),
    })
    await c.hydrate()
    await c.request('/repos/a/b/releases', { method: 'POST', body: '{}' })
    await c.flushCache()
    const written = JSON.parse(k.store['ghx.rc.v1.me'])
    expect(written['/repos/a/b/releases']).toBeUndefined()
  })
})

/**
 * 请求压缩（N1）。
 *
 * 目标只有一个：同样的字节不要发两次。这里钉的是「什么时候合并、什么时候不合并」——
 * 合并错了比不合并更糟：带取消的请求被合并，会让一个页面的卸载掐掉另一个页面的请求。
 */
describe('并发合并与计数', () => {
  function gateFetch(): { fetchImpl: typeof fetch; open: () => void; calls: () => number } {
    let open: () => void = () => {}
    const gate = new Promise<void>((resolve) => {
      open = resolve
    })
    const fn = vi.fn(async () => {
      await gate
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    })
    return { fetchImpl: fn as unknown as typeof fetch, open, calls: () => fn.mock.calls.length }
  }

  it('同一 GET 并发只发一次，两份拿到同一份数据', async () => {
    const g = gateFetch()
    const c = new GitHubClient({ token: 't', fetchImpl: g.fetchImpl, retryDelayMs: 0 })
    const p1 = c.request<{ ok: boolean }>('/user')
    const p2 = c.request<{ ok: boolean }>('/user')
    g.open()
    const [a, b] = await Promise.all([p1, p2])
    expect(g.calls()).toBe(1)
    expect(a.data).toEqual({ ok: true })
    expect(b.data).toEqual({ ok: true })
    expect(c.stats.requests).toBe(1)
    expect(c.stats.coalesced).toBe(1)
  })

  it('带 signal 的不合并 —— 一次取消不能掐掉别人的请求', async () => {
    const g = gateFetch()
    const c = new GitHubClient({ token: 't', fetchImpl: g.fetchImpl, retryDelayMs: 0 })
    const ctrl = new AbortController()
    const p1 = c.request('/user', { signal: ctrl.signal })
    const p2 = c.request('/user')
    g.open()
    await Promise.all([p1, p2])
    expect(g.calls()).toBe(2)
    expect(c.stats.coalesced).toBe(0)
  })

  it('fresh / conditional 不参与合并，各自回源', async () => {
    const g = gateFetch()
    const c = new GitHubClient({ token: 't', fetchImpl: g.fetchImpl, retryDelayMs: 0 })
    const p1 = c.request('/user', {}, { fresh: true })
    const p2 = c.request('/user', {}, { fresh: true })
    g.open()
    await Promise.all([p1, p2])
    expect(g.calls()).toBe(2)
  })

  it('失败之后合并表会清掉，下一次照常重新发', async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(new Response('{}', { status: 500 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    const c = new GitHubClient({ token: 't', fetchImpl: fn as unknown as typeof fetch, retryDelayMs: 0 })
    await expect(c.request('/user')).rejects.toBeInstanceOf(GitHubError)
    await expect(c.request('/user')).resolves.toMatchObject({ data: { ok: true } })
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('缓存命中不再发请求，并记进 memoryHits', async () => {
    const fn = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const c = new GitHubClient({ token: 't', fetchImpl: fn as unknown as typeof fetch, retryDelayMs: 0 })
    await c.request('/user')
    await c.request('/user')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(c.stats.memoryHits).toBe(1)
  })

  it('requests 口径：缓存命中不计入', async () => {
    const fn = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const c = new GitHubClient({ token: 't', fetchImpl: fn as unknown as typeof fetch, retryDelayMs: 0 })
    await c.request('/user')
    await c.request('/user')
    expect(fn).toHaveBeenCalledTimes(1)
    expect(c.stats.requests).toBe(1)
  })

  it('requests 口径：GET 网络层失败自动重试各算一次', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    const c = new GitHubClient({ token: 't', fetchImpl: fn as unknown as typeof fetch, retryDelayMs: 0 })
    await c.request('/user')
    expect(fn).toHaveBeenCalledTimes(2)
    expect(c.stats.requests).toBe(2)
  })

  it('requests 口径：匿名降级到带令牌重发各算一次，分别记在两个实例上', async () => {
    const log: string[] = []
    const recorder = (who: string) => async (url: string, init?: RequestInit) => {
      log.push(`${who} ${(init?.method ?? 'GET')} ${url}`)
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    const anon = new GitHubClient({ token: '', tokenId: 'anon', fetchImpl: recorder('anon') as unknown as typeof fetch })
    const client = new GitHubClient({
      token: 't',
      tokenId: 'me',
      anonClient: anon,
      fetchImpl: recorder('me') as unknown as typeof fetch,
    })
    // 公开仓库走匿名；匿名 404 才换令牌。这里直接用带令牌的路径验证两个实例分别计数：
    await client.request('/user')
    expect(client.stats.requests).toBe(1)
    expect(anon.stats.requests).toBe(0)
  })

  it('requests 口径：匿名 404 后换令牌重发，两个实例各记一次', async () => {
    const anonFn = vi.fn(async () => new Response('{}', { status: 404 }))
    const meFn = vi.fn(async () =>
      new Response(JSON.stringify({ private: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    )
    const anon = new GitHubClient({ token: '', tokenId: 'anon', fetchImpl: anonFn as unknown as typeof fetch })
    const client = new GitHubClient({
      token: 't',
      tokenId: 'me',
      anonClient: anon,
      fetchImpl: meFn as unknown as typeof fetch,
    })
    await client.request('/repos/o/r')
    expect(anon.stats.requests).toBe(1)
    expect(client.stats.requests).toBe(1)
  })

  it('304 记进 notModified（打了一次网络，但没有下发 body）', async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ n: 1 }), {
          status: 200,
          headers: { 'content-type': 'application/json', etag: 'W/"1"' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { etag: 'W/"1"' } }))
    const c = new GitHubClient({ token: 't', fetchImpl: fn as unknown as typeof fetch, retryDelayMs: 0 })
    await c.request('/notifications')
    const r = await c.request('/notifications', {}, { conditional: true })
    expect(r.data).toEqual({ n: 1 })
    expect(c.stats.notModified).toBe(1)
  })
})
