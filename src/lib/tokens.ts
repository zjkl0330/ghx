import type { GitHubClient } from './api'
import type { RateLimit, TokenStatus } from './types'

export interface ProbeResult {
  login: string
  name: string | null
  /** GitHub 头像；可能为空 */
  avatarUrl: string | null
  scopes: string[]
  rate: RateLimit | null
  /**
   * 生效的过期时间（ISO）。优先用 GitHub 响应头给的，没有才退回用户手填的。
   * 手填只是给「没有过期时间的老令牌」和离线场景兜底，不能盖过服务端的说法。
   */
  expiresAt: string | null
  status: TokenStatus
  checkedAt: string
}

/**
 * 解析 `github-authentication-token-expiration` 响应头。
 *
 * GitHub 给的是 `2021-10-11 23:45:00 UTC` 这种「空格分隔 + UTC 后缀」的写法，
 * 不是一个标准 ISO 串：把它整个丢给 Date.parse，各引擎对 UTC 后缀的处理并不一致。
 * 这里按格式拆开自己拼，认不出就返回 null —— 宁可不提醒，也不能把过期时间算错一天。
 */
export function parseTokenExpiration(raw: string | null | undefined): string | null {
  if (!raw) return null
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?(?:\.\d+)?(?:\s*UTC|Z)?$/i.exec(raw.trim())
  if (!m) return null
  const iso = `${m[1]}T${m[2]}:${m[3] ?? '00'}Z`
  return Number.isNaN(Date.parse(iso)) ? null : iso
}

/**
 * 联网确认令牌归属与 scopes。注意 classic 令牌的 scopes 来自响应头
 * x-oauth-scopes；fine-grained 令牌该头为空，这是 GitHub 的既有行为，
 * 不代表令牌无效。
 */
export async function probeToken(client: GitHubClient, expiresAt: string | null = null): Promise<ProbeResult> {
  const { data, scopes, rate } = await client.whoami()
  // 服务端在响应头里给了真实过期时间就以它为准；没给（永久令牌 / 旧端点）才用手填值
  const effective = client.tokenExpiresAt ?? expiresAt
  return {
    login: data.login,
    name: data.name,
    avatarUrl: data.avatar_url ?? null,
    scopes,
    rate,
    expiresAt: effective,
    status: classifyExpiry(effective),
    checkedAt: new Date().toISOString(),
  }
}

/** 剩余天数，向上取整；无过期时间返回 null。 */
export function daysUntil(iso: string | null, now: number = Date.now()): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  if (Number.isNaN(t)) return null
  return Math.ceil((t - now) / 86_400_000)
}

/** 7 天内到期视为 expiring，负数为 expired。 */
export function classifyExpiry(iso: string | null, now: number = Date.now()): TokenStatus {
  const d = daysUntil(iso, now)
  if (d === null) return 'ok'
  if (d < 0) return 'expired'
  if (d <= 7) return 'expiring'
  return 'ok'
}

const RISKY = new Set([
  'admin:org',
  'delete_repo',
  'admin:repo_hook',
  'admin:public_key',
  'write:org',
  'admin:gpg_key',
])

/** 列出具备破坏性的 scope，界面上标红提醒。 */
export function riskyScopes(scopes: string[]): string[] {
  return scopes.filter((s) => RISKY.has(s))
}

/** 修改可见度所需的最小权限判断，仅用于本地预检，最终以接口为准。 */
export function canManageVisibility(scopes: string[], kind: 'classic' | 'fine-grained'): boolean {
  if (kind === 'fine-grained') return true // 细粒度权限不在 scopes 头里，交给接口判定
  if (scopes.length === 0) return false
  return scopes.includes('repo') || scopes.includes('public_repo')
}
