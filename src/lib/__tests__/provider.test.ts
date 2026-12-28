import { describe, expect, it } from 'vitest'
import {
  PROVIDERS,
  looksLikeProviderToken,
  providerFromUrl,
  providerLabel,
  providerOf,
} from '../provider'

/**
 * R1 的隔离靠这张表：平台必须能从记录里读出来，且旧记录不能因此失效。
 *
 * 最要紧的两条：
 *  · 认不出平台时一律算 GitHub（历史数据只有 GitHub，错判会打错接口）；
 *  · 令牌校验按平台来，但不能把用户手里合法的令牌误杀。
 */
describe('从接口地址反推平台', () => {
  it('三个官方地址各认各的', () => {
    expect(providerFromUrl('https://api.github.com')).toBe('github')
    expect(providerFromUrl('https://gitee.com/api/v5')).toBe('gitee')
    expect(providerFromUrl('https://gitlab.com/api/v4')).toBe('gitlab')
  })

  it('子域名与大小写都能认', () => {
    expect(providerFromUrl('https://API.GitHub.com/')).toBe('github')
    expect(providerFromUrl('https://gitlab.example.com/api/v4')).toBe('github')
  })

  it('自建实例认不出来时按 GitHub 兜底 —— 不能让老记录失效', () => {
    expect(providerFromUrl('https://git.example.com/api/v4')).toBe('github')
    expect(providerFromUrl('https://ghe.internal/api/v3')).toBe('github')
  })

  it('空值与脏字符串不炸', () => {
    expect(providerFromUrl(null)).toBe('github')
    expect(providerFromUrl('')).toBe('github')
    expect(providerFromUrl('不是地址')).toBe('github')
  })
})

describe('记录属于哪个平台', () => {
  it('显式字段优先于接口地址', () => {
    expect(providerOf({ provider: 'gitlab', baseUrl: 'https://api.github.com' })).toBe('gitlab')
  })

  it('旧记录没有 provider，只看 baseUrl', () => {
    expect(providerOf({ baseUrl: 'https://gitee.com/api/v5' })).toBe('gitee')
    expect(providerOf({ baseUrl: '' })).toBe('github')
    expect(providerOf(null)).toBe('github')
  })

  it('字段里是拼错的值时退回地址推断', () => {
    expect(providerOf({ provider: 'gitlabx' as never, baseUrl: 'https://gitee.com/api/v5' })).toBe('gitee')
  })

  it('每个平台都有能给界面看的名字与默认地址', () => {
    for (const meta of Object.values(PROVIDERS)) {
      expect(meta.label.length).toBeGreaterThan(0)
      expect(meta.baseUrl.startsWith('https://')).toBe(true)
      expect(providerLabel(meta.id)).toBe(meta.label)
    }
  })
})

describe('令牌格式校验', () => {
  it('GitHub 的三种前缀都认', () => {
    expect(looksLikeProviderToken('github', 'ghp_' + 'a'.repeat(36))).toBe(true)
    expect(looksLikeProviderToken('github', 'github_pat_' + 'A1_'.repeat(10))).toBe(true)
    expect(looksLikeProviderToken('github', 'gho_' + 'b'.repeat(36))).toBe(true)
  })

  it('Gitee 的裸串认，GitLab 的 glpat- 认', () => {
    expect(looksLikeProviderToken('gitee', 'c'.repeat(32))).toBe(true)
    expect(looksLikeProviderToken('gitlab', 'glpat-' + 'd'.repeat(20))).toBe(true)
    expect(looksLikeProviderToken('gitlab', 'e'.repeat(20))).toBe(true)
  })

  it('太短、空串、带空白一律挡掉（复制时带的换行最常见）', () => {
    expect(looksLikeProviderToken('github', 'ghp_short')).toBe(false)
    expect(looksLikeProviderToken('gitee', '')).toBe(false)
    expect(looksLikeProviderToken('gitlab', 'glpat-' + 'a'.repeat(20) + '\n')).toBe(false)
    expect(looksLikeProviderToken('github', 'ghp_' + 'a'.repeat(18) + ' b')).toBe(false)
  })

  it('格式规则是宽松的：只挡「明显不是令牌」，不互斥', () => {
    // 同一串放在别的平台规则下也可能通过 —— 校验只负责挡住一眼假的值，
    // 归属对不对必须靠联网确认，别指望本地正则分辨平台
    const ghp = 'ghp_' + 'a'.repeat(36)
    expect(looksLikeProviderToken('github', ghp)).toBe(true)
    expect(looksLikeProviderToken('gitee', ghp)).toBe(true)
    expect(looksLikeProviderToken('gitlab', 'glpat-' + 'a'.repeat(20))).toBe(true)
  })
})
