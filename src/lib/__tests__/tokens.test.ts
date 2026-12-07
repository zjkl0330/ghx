import { describe, expect, it } from 'vitest'
import {
  canManageVisibility,
  classifyExpiry,
  daysUntil,
  parseTokenExpiration,
  probeToken,
  riskyScopes,
} from '../tokens'
import type { GitHubClient } from '../api'

const DAY = 86_400_000
const NOW = Date.parse('2026-11-02T00:00:00Z')

describe('daysUntil', () => {
  it('无过期时间返回 null', () => {
    expect(daysUntil(null, NOW)).toBeNull()
  })
  it('向上取整剩余天数', () => {
    expect(daysUntil(new Date(NOW + 4.2 * DAY).toISOString(), NOW)).toBe(5)
  })
  it('非法日期返回 null', () => {
    expect(daysUntil('not-a-date', NOW)).toBeNull()
  })
})

describe('classifyExpiry', () => {
  it('无期限视为 ok', () => {
    expect(classifyExpiry(null, NOW)).toBe('ok')
  })
  it('已过期', () => {
    expect(classifyExpiry(new Date(NOW - DAY).toISOString(), NOW)).toBe('expired')
  })
  it('7 天内为 expiring', () => {
    expect(classifyExpiry(new Date(NOW + 3 * DAY).toISOString(), NOW)).toBe('expiring')
  })
  it('恰好 7 天仍是 expiring', () => {
    expect(classifyExpiry(new Date(NOW + 7 * DAY).toISOString(), NOW)).toBe('expiring')
  })
  it('8 天以上为 ok', () => {
    expect(classifyExpiry(new Date(NOW + 20 * DAY).toISOString(), NOW)).toBe('ok')
  })
})

describe('riskyScopes', () => {
  it('挑出破坏性 scope', () => {
    expect(riskyScopes(['repo', 'admin:org', 'delete_repo', 'workflow'])).toEqual(['admin:org', 'delete_repo'])
  })
  it('普通 scope 不误报', () => {
    expect(riskyScopes(['repo', 'read:user'])).toEqual([])
  })
})

describe('canManageVisibility', () => {
  it('classic 无 repo scope 时判定不可用', () => {
    expect(canManageVisibility(['read:user'], 'classic')).toBe(false)
  })
  it('classic 带 repo 可用', () => {
    expect(canManageVisibility(['repo'], 'classic')).toBe(true)
  })
  it('fine-grained 交给接口判定', () => {
    expect(canManageVisibility([], 'fine-grained')).toBe(true)
  })
})

describe('parseTokenExpiration', () => {
  it('解析 GitHub 的「空格 + UTC」写法', () => {
    expect(parseTokenExpiration('2026-12-31 08:00:00 UTC')).toBe('2026-12-31T08:00:00Z')
  })
  it('缺秒也认', () => {
    expect(parseTokenExpiration('2026-12-31 08:00 UTC')).toBe('2026-12-31T08:00:00Z')
  })
  it('已经把 UTC 写成 Z 也认', () => {
    expect(parseTokenExpiration('2026-12-31T08:00:00Z')).toBe('2026-12-31T08:00:00Z')
  })
  it('认不出返回 null，不瞎猜', () => {
    expect(parseTokenExpiration('next tuesday')).toBeNull()
    expect(parseTokenExpiration('')).toBeNull()
    expect(parseTokenExpiration(null)).toBeNull()
  })
})

describe('probeToken 的过期时间来源', () => {
  function fakeClient(expiresAt: string | null) {
    return {
      tokenExpiresAt: expiresAt,
      whoami: async () => ({
        data: { login: 'octocat', name: null, avatar_url: null },
        scopes: ['repo'],
        rate: null,
      }),
    } as unknown as GitHubClient
  }

  it('响应头给了过期时间就以它为准，盖过手填值', async () => {
    const r = await probeToken(fakeClient('2020-01-01T00:00:00Z'), '2099-01-01')
    expect(r.expiresAt).toBe('2020-01-01T00:00:00Z')
    expect(r.status).toBe('expired')
  })
  it('响应头没有时退回手填值', async () => {
    const r = await probeToken(fakeClient(null), '2099-01-01')
    expect(r.expiresAt).toBe('2099-01-01')
    expect(r.status).toBe('ok')
  })
  it('两边都没有就是 null', async () => {
    const r = await probeToken(fakeClient(null), null)
    expect(r.expiresAt).toBeNull()
    expect(r.status).toBe('ok')
  })
})
