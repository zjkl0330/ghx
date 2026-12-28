import { describe, expect, it } from 'vitest'
import type { GitHubClient } from '../api'
import {
  PROVIDER_CAPABILITIES,
  ProviderNotReadyError,
  adapterFor,
  clampPerPage,
  githubAdapter,
  giteeAdapter,
  gitlabAdapter,
  httpAdapterFor,
} from '../providers'

/**
 * R4 的接口只做两件事：把「平台能干什么」说清楚，把「取仓库」收成一个入口。
 *
 * 这里最要紧的是**别让未接入的平台假装能用**：Gitee 的账号打到
 * api.github.com 只会得到 401，用户根本看不出问题在哪。
 */
function fakeClient(): { client: Pick<GitHubClient, 'request'>; paths: string[] } {
  const paths: string[] = []
  const client = {
    request: async <T>(path: string): Promise<{ data: T; rate: null; scopes: null; link: null }> => {
      paths.push(path)
      if (path.startsWith('/user/repos')) {
        return { data: [{ full_name: 'a/b' }] as unknown as T, rate: null, scopes: null, link: null }
      }
      return { data: { full_name: 'a/b' } as unknown as T, rate: null, scopes: null, link: null }
    },
  } as unknown as Pick<GitHubClient, 'request'>
  return { client, paths }
}

describe('平台能力表', () => {
  it('GitHub 是全量能力', () => {
    expect(PROVIDER_CAPABILITIES.github.has('discussions')).toBe(true)
    expect(PROVIDER_CAPABILITIES.github.has('starLists')).toBe(true)
    expect(PROVIDER_CAPABILITIES.github.has('workflows')).toBe(true)
  })

  it('Gitee / GitLab 只认「确实有」的那几项，不能假装有 Star 列表', () => {
    for (const id of ['gitee', 'gitlab'] as const) {
      const caps = PROVIDER_CAPABILITIES[id]
      expect(caps.has('repos.read')).toBe(true)
      expect(caps.has('discussions')).toBe(false)
      expect(caps.has('starLists')).toBe(false)
      expect(caps.has('notifications')).toBe(false)
      // 写操作没接，不能勾成已支持
      expect(caps.has('repos.write')).toBe(false)
    }
  })
})

describe('adapterFor', () => {
  it('GitHub 给出可用适配器', () => {
    const { client } = fakeClient()
    const a = adapterFor('github', client)
    expect(a.id).toBe('github')
    expect(a.label).toBe('GitHub')
    expect(a.supports('repos.read')).toBe(true)
  })

  it('未接入的平台显式报错，而不是回落到 GitHub', () => {
    const { client } = fakeClient()
    expect(() => adapterFor('gitee', client)).toThrow(ProviderNotReadyError)
    try {
      adapterFor('gitlab', client)
    } catch (err) {
      expect((err as Error).message).toContain('GitLab')
    }
  })
})

describe('GitHub 适配器', () => {
  it('取单个仓库：owner/name 要编码，斜杠不能被带进路径之外', async () => {
    const { client, paths } = fakeClient()
    const a = githubAdapter(client)
    await a.getRepo({ owner: 'a b', name: 'c/d' })
    expect(paths[0]).toBe('/repos/a%20b/c%2Fd')
  })

  it('列仓库：带上分页与排序，返回数组', async () => {
    const { client, paths } = fakeClient()
    const a = githubAdapter(client)
    const list = await a.listRepos({ page: 3, perPage: 50 })
    expect(paths[0]).toBe('/user/repos?per_page=50&page=3&sort=updated')
    expect(list).toEqual([{ full_name: 'a/b' }])
  })

  it('分页参数越界要夹住，而不是让服务端回 400', () => {
    expect(clampPerPage(undefined)).toBe(30)
    expect(clampPerPage(0)).toBe(1)
    expect(clampPerPage(500)).toBe(100)
    expect(clampPerPage(Number.NaN)).toBe(30)
  })

  it('返回不是数组时给空数组，别把 null 传到列表里', async () => {
    const client = {
      request: async () => ({ data: null, rate: null, scopes: null, link: null }),
    } as unknown as Pick<GitHubClient, 'request'>
    expect(await githubAdapter(client).listRepos()).toEqual([])
  })
})

describe('Gitee / GitLab 适配器（P2，未联调）', () => {
  /** 记录请求，按 URL 回不同数据 */
  function fakeFetch(reply: (url: string) => unknown) {
    const calls: { url: string; headers?: Record<string, string> }[] = []
    const f = async (url: string, init?: { headers?: Record<string, string> }) => {
      calls.push({ url, headers: init?.headers })
      const body = reply(url)
      return {
        ok: true,
        status: 200,
        json: async () => body,
        text: async () => '',
      }
    }
    return { f, calls }
  }

  it('Gitee 用 Authorization: token 头，令牌不进 URL', async () => {
    const { f, calls } = fakeFetch((url) => (url.includes('/user/repos') ? [{ full_name: 'a/b' }] : { full_name: 'a/b' }))
    const a = giteeAdapter({ token: 'secret-token', fetchImpl: f })
    await a.getRepo({ owner: 'a', name: 'b' })
    await a.listRepos({ page: 2, perPage: 20 })
    expect(calls[0].url).toBe('https://gitee.com/api/v5/repos/a/b')
    expect(calls[0].headers?.Authorization).toBe('token secret-token')
    expect(calls[1].url).toBe('https://gitee.com/api/v5/user/repos?page=2&per_page=20&sort=updated')
    for (const c of calls) expect(c.url).not.toContain('secret-token')
  })

  it('Gitee 自建实例可配 baseUrl，尾斜杠不会拼出双斜杠', async () => {
    const { f, calls } = fakeFetch(() => ({}))
    const a = giteeAdapter({ token: 't', baseUrl: 'https://git.example.com/api/v5/', fetchImpl: f })
    await a.getRepo({ owner: 'o', name: 'n' })
    expect(calls[0].url).toBe('https://git.example.com/api/v5/repos/o/n')
  })

  it('GitLab 用 PRIVATE-TOKEN，仓库路径整段编码', async () => {
    const { f, calls } = fakeFetch(() => [{ id: 1 }])
    const a = gitlabAdapter({ token: 'glpat-x', fetchImpl: f })
    await a.getRepo({ owner: 'group/sub', name: 'proj' })
    await a.listRepos()
    expect(calls[0].url).toBe('https://gitlab.com/api/v4/projects/group%2Fsub%2Fproj')
    expect(calls[0].headers?.['PRIVATE-TOKEN']).toBe('glpat-x')
    expect(calls[1].url).toContain('/projects?membership=true')
  })

  it('返回不是数组时给空数组；非 2xx 抛带状态码的错误', async () => {
    const okNull = async () => ({ ok: true, status: 200, json: async () => null, text: async () => '' })
    expect(await giteeAdapter({ token: 't', fetchImpl: okNull }).listRepos()).toEqual([])

    const bad = async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => 'bad token' })
    await expect(giteeAdapter({ token: 't', fetchImpl: bad }).getRepo({ owner: 'a', name: 'b' })).rejects.toThrow(
      /401/,
    )
  })

  it('能力表跟着平台走：Gitee 没有 Discussions，GitLab 没有 Star 列表', () => {
    const { f } = fakeFetch(() => ({}))
    expect(giteeAdapter({ token: 't', fetchImpl: f }).supports('discussions')).toBe(false)
    expect(gitlabAdapter({ token: 't', fetchImpl: f }).supports('starLists')).toBe(false)
  })

  it('httpAdapterFor 按平台分派，GitHub 不走这条路', () => {
    const { f } = fakeFetch(() => ({}))
    expect(httpAdapterFor('gitee', { token: 't', fetchImpl: f }).id).toBe('gitee')
    expect(httpAdapterFor('gitlab', { token: 't', fetchImpl: f }).id).toBe('gitlab')
    expect(() => httpAdapterFor('github', { token: 't', fetchImpl: f })).toThrow(ProviderNotReadyError)
  })
})
