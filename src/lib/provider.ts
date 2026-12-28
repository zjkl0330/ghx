/**
 * 平台（provider）识别。
 *
 * R1 只做「认得出来、隔离得住」：GitHub 是唯一全功能实现，Gitee / GitLab 的
 * 真正接入在后面（R4 ProviderAdapter、P2 的写操作）。这里定的是三件事：
 *
 *   1. 一条账号记录属于哪个平台；
 *   2. 由此推出的默认接口地址；
 *   3. 这个平台上的令牌长什么样（**只做本地格式校验**，真实有效性必须联网确认）。
 *
 * 为什么不靠 login 判断平台：同一个 `@name` 在 GitHub 和 Gitee 是两个人。
 * 平台是账号的属性，不是名字的推论 —— 靠名字猜，迟早把两个账号的仓库混在一起。
 */

export type ProviderId = 'github' | 'gitee' | 'gitlab'

/** GitHub 令牌：经典 PAT 是 ghp_/gho_/ghu_ + 36 位，细粒度是 github_pat_ 前缀 */
function looksLikeGithub(secret: string): boolean {
  if (secret.startsWith('github_pat_')) return /^github_pat_[A-Za-z0-9_]{20,}$/.test(secret)
  if (/^gh[pou]_/.test(secret)) return /^gh[pou]_[A-Za-z0-9]{20,}$/.test(secret)
  // 老版本与自建 GitHub Enterprise 都可能给一串裸的字母数字
  return /^[A-Za-z0-9_]{20,}$/.test(secret)
}

/** Gitee 私人令牌是一串十六进制，长度随版本变化；放宽到下划线，别误杀用户粘贴的值 */
function looksLikeGitee(secret: string): boolean {
  return /^[A-Za-z0-9_-]{20,64}$/.test(secret)
}

/** GitLab PAT 以 glpat- 开头；老版本与自建实例可能给 20 位裸串 */
function looksLikeGitlab(secret: string): boolean {
  if (secret.startsWith('glpat-')) return /^glpat-[A-Za-z0-9_-]{20,}$/.test(secret)
  return /^[A-Za-z0-9_-]{20,}$/.test(secret)
}

export interface ProviderMeta {
  id: ProviderId
  label: string
  /** 默认接口基地址；自建实例由记录里的 baseUrl 覆盖 */
  baseUrl: string
  looksRight: (secret: string) => boolean
}

export const PROVIDERS: Record<ProviderId, ProviderMeta> = {
  github: { id: 'github', label: 'GitHub', baseUrl: 'https://api.github.com', looksRight: looksLikeGithub },
  gitee: { id: 'gitee', label: 'Gitee', baseUrl: 'https://gitee.com/api/v5', looksRight: looksLikeGitee },
  gitlab: { id: 'gitlab', label: 'GitLab', baseUrl: 'https://gitlab.com/api/v4', looksRight: looksLikeGitlab },
}

/** 已知平台的主机名；顺序无意义，都按后缀匹配 */
const BY_HOST: Array<[RegExp, ProviderId]> = [
  [/(^|\.)gitee\.com$/i, 'gitee'],
  [/(^|\.)gitlab\.com$/i, 'gitlab'],
  [/(^|\.)github\.com$/i, 'github'],
]

/**
 * 从接口地址反推平台。
 *
 * 认不出来一律按 GitHub：历史数据只有 GitHub，而把自建实例错判成 GitHub
 * 只会打错接口、不会串账号；反过来把 GitHub 判成别的平台，会直接让老用户
 * 的记录全部失效。自建 GitLab / Gitee 企业版必须在记录里显式写 provider。
 */
export function providerFromUrl(raw: string | null | undefined): ProviderId {
  if (!raw) return 'github'
  let host = ''
  try {
    host = new URL(raw).hostname
  } catch {
    // 不是合法 URL：退化成字符串匹配，别让一条脏数据把记录判成别的平台
    host = raw.trim().toLowerCase()
  }
  for (const [re, id] of BY_HOST) {
    if (re.test(host)) return id
  }
  return 'github'
}

/**
 * 记录属于哪个平台：显式字段优先，其次看 baseUrl。
 *
 * 旧备份里没有 provider 字段，靠 baseUrl 推断；两者都缺就是 GitHub ——
 * 这让 R1 不需要迁移任何历史数据（"只加字段，不改键"）。
 */
export function providerOf(
  rec: { provider?: ProviderId; baseUrl?: string } | null | undefined,
): ProviderId {
  if (!rec) return 'github'
  if (rec.provider && PROVIDERS[rec.provider]) return rec.provider
  return providerFromUrl(rec.baseUrl)
}

export function providerLabel(id: ProviderId): string {
  return PROVIDERS[id].label
}

/**
 * 令牌格式校验。
 *
 * 空串、带空白的一律挡掉：从聊天软件里复制常带换行，那种值存进去之后
 * 每次请求都 401，用户只会以为「这个 App 连不上」。调用方负责在比对前
 * 自己 trim 一次（保险库就是这么做的），这里不替它抹掉空白。
 *
 * 注意：这里只是「看起来像令牌」。Gitee 的裸串规则宽到能容纳 GitHub 令牌，
 * 平台之间并不互斥 —— 真正的归属只能靠/ user 接口联网确认。
 */
export function looksLikeProviderToken(id: ProviderId, secret: string): boolean {
  const t = secret ?? ''
  if (!t || /\s/.test(t)) return false
  return PROVIDERS[id].looksRight(t)
}
