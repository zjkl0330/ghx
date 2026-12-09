import { describe, expect, it } from 'vitest'
import { canGoAnonymous, mergeQuota, quotaUpdate, shouldRetryWithToken } from '../anon'

describe('canGoAnonymous：公开只读才匿名', () => {
  it('仓库元信息、目录、自述可以匿名', () => {
    expect(canGoAnonymous('GET', '/repos/a/b', 'me')).toBe(true)
    expect(canGoAnonymous('GET', '/repos/a/b/readme', 'me')).toBe(true)
    expect(canGoAnonymous('GET', '/repos/a/b/contents/src', 'me')).toBe(true)
    expect(canGoAnonymous('GET', '/repos/a/b/contents?ref=dev', 'me')).toBe(true)
  })

  it('发行版、分支、语言这类公开子资源也可以', () => {
    for (const p of [
      '/repos/a/b/releases',
      '/repos/a/b/releases/1',
      '/repos/a/b/branches',
      '/repos/a/b/tags',
      '/repos/a/b/languages',
      '/repos/a/b/forks',
      '/repos/a/b/stargazers',
      '/repos/a/b/commits',
      '/repos/a/b/commits/abc',
      '/repos/a/b/compare/main...dev',
    ]) {
      expect(canGoAnonymous('GET', p, 'me')).toBe(true)
    }
  })

  it('查询参数与结尾斜杠不影响判断', () => {
    expect(canGoAnonymous('GET', '/search/repositories?q=ghx', 'me')).toBe(true)
    expect(canGoAnonymous('GET', '/repos/a/b/', 'me')).toBe(true)
  })

  it('写操作一律不匿名', () => {
    expect(canGoAnonymous('PUT', '/repos/a/b', 'me')).toBe(false)
    expect(canGoAnonymous('POST', '/repos/a/b/issues', 'me')).toBe(false)
    expect(canGoAnonymous('DELETE', '/user/starred/a/b', 'me')).toBe(false)
  })

  it('跟人走的接口不匿名：/user、star 状态、通知、订阅', () => {
    for (const p of [
      '/user',
      '/user/repos',
      '/user/starred/a/b',
      '/notifications',
      '/repos/a/b/subscription',
      '/repos/a/b/collaborators',
      '/repos/a/b/actions/runs',
    ]) {
      expect(canGoAnonymous('GET', p, 'me')).toBe(false)
    }
  })

  it('/search/code 不放行：匿名本来就要登录', () => {
    expect(canGoAnonymous('GET', '/search/code?q=x', 'me')).toBe(false)
    expect(canGoAnonymous('GET', '/search/issues?q=x', 'me')).toBe(false)
  })

  it('没有账号时不做匿名降级（本来就没令牌可省）', () => {
    expect(canGoAnonymous('GET', '/repos/a/b', null)).toBe(false)
    expect(canGoAnonymous('GET', '/repos/a/b', '')).toBe(false)
  })
})

describe('shouldRetryWithToken', () => {
  it('404 / 401 / 403 说明匿名这条路走不通', () => {
    expect(shouldRetryWithToken(404)).toBe(true)
    expect(shouldRetryWithToken(401)).toBe(true)
    expect(shouldRetryWithToken(403)).toBe(true)
  })

  it('5xx 与 422 不换令牌：换谁发都一样', () => {
    expect(shouldRetryWithToken(500)).toBe(false)
    expect(shouldRetryWithToken(502)).toBe(false)
    expect(shouldRetryWithToken(422)).toBe(false)
  })
})

describe('quotaUpdate / mergeQuota：两份额度分开记', () => {
  function h(map: Record<string, string>): Headers {
    return new Headers(map)
  }

  it('带令牌的请求更新 token 那份', () => {
    const q = quotaUpdate(h({ 'x-ratelimit-limit': '5000', 'x-ratelimit-remaining': '4999' }), false, '/repos/a/b')
    expect(q).toEqual({ token: { limit: 5000, remaining: 4999, resource: 'core' }, anon: null })
  })

  it('匿名请求更新 anon 那份，不碰 token', () => {
    const q = quotaUpdate(h({ 'x-ratelimit-limit': '60', 'x-ratelimit-remaining': '59' }), true, '/repos/a/b')
    expect(q).toEqual({ anon: { limit: 60, remaining: 59, resource: 'core' }, token: null })
  })

  it('响应头声明 search 时按 search 记，没有这个头就看路径', () => {
    const byHeader = quotaUpdate(
      h({ 'x-ratelimit-limit': '30', 'x-ratelimit-remaining': '28', 'x-ratelimit-resource': 'search' }),
      false,
      '/repos/a/b',
    )
    expect(byHeader?.token?.resource).toBe('search')
    const byPath = quotaUpdate(h({ 'x-ratelimit-limit': '30', 'x-ratelimit-remaining': '28' }), false, '/search/repositories?q=x')
    expect(byPath?.token?.resource).toBe('search')
  })

  it('缺少限流头时返回 null，不把旧值抹成 0', () => {
    expect(quotaUpdate(h({}), false, '/repos/a/b')).toBeNull()
  })

  it('合并只覆盖被更新的那一半', () => {
    const before = {
      token: { limit: 5000, remaining: 100, resource: 'core' as const },
      anon: { limit: 60, remaining: 10, resource: 'core' as const },
    }
    const next = mergeQuota(before, {
      anon: { limit: 60, remaining: 9, resource: 'core' },
      token: null,
    })
    expect(next.token?.remaining).toBe(100)
    expect(next.anon?.remaining).toBe(9)
    expect(mergeQuota(before, null)).toBe(before)
  })
})
