/**
 * 「这条请求可以不花令牌吗」——集中判断，别散在调用点。
 *
 * 背景：令牌配额是 5000 次/小时，听起来很多，但仓库页一进去就是十几个请求
 * （元信息、自述、目录、语言、发行版、分支…），热门页翻两页再点开几个详情，
 * 一天就能吃掉不少。而**公开数据本来就能匿名读**，匿名额度是另一份 60 次/小时的
 * 预算，和令牌那份完全分开。
 *
 * 所以规则是：**能匿名读的就匿名读，只有必须带身份或匿名也看不到的才用令牌。**
 * 那些「私有的、属于某个账号的」请求一律不动 —— 匿名发过去只会拿到 404 / 401，
 * 既不是优化，还会把错误暴露在界面上。
 *
 * 这里只做分类，不做发请求。分类写成纯函数是为了能对着表断言：
 * 加一条规则就得在这里加一行测试，像 `as-array` 那份清单一样。
 */

/**
 * 公开只读接口：任何人（含未登录访客）都能读到同样的内容。
 * 匹配的是**路径**（已去掉 query），用「前缀 + 结尾」两种形式表达，
 * 带 `*` 的表示中间可以夹任意段。
 */
const PUBLIC_GET: readonly RegExp[] = [
  // 仓库元信息与目录：公开仓库匿名可读，私有仓库匿名回 404 → 调用方会退回带令牌
  /^\/repos\/[^/]+\/[^/]+$/,
  /^\/repos\/[^/]+\/[^/]+\/(contents|readme|languages|topics|license)(\/.*)?$/,
  /^\/repos\/[^/]+\/[^/]+\/(branches|tags|commits|releases|forks|stargazers)(\/.*)?$/,
  /^\/repos\/[^/]+\/[^/]+\/(contributors|subscribers|events|traffic\/views)$/,
  /^\/repos\/[^/]+\/[^/]+\/compare\/.*$/,
  // 用户资料与公开仓库列表
  /^\/users\/[^/]+$/,
  /^\/users\/[^/]+\/repos$/,
  /^\/users\/[^/]+\/starred$/,
  /^\/users\/[^/]+\/followers$/,
  /^\/users\/[^/]+\/following$/,
  /^\/users\/[^/]+\/gists$/,
  // 搜索：公开仓库 / 代码也能匿名搜，配额是匿名 10 次/分钟之外的另一档
  /^\/search\/repositories$/,
  // 代码 / Issue / 提交搜索**不放**进来：`/search/code` 匿名要登录，
  // `/search/issues` 与 `/search/commits` 也不给匿名完整结果，放进来只会多一次失败往返
  /^\/search\/users$/,
  /^\/search\/topics$/,
  // Gist 与单条 Issue / PR（公开仓库里的）
  /^\/gists\/[^/]+$/,
  /^\/repos\/[^/]+\/[^/]+\/issues\/\d+$/,
  /^\/repos\/[^/]+\/[^/]+\/pulls\/\d+$/,
]

/**
 * 这些路径**看起来**像公开的，但响应里带着「我 star 了没有」「我的权限位」
 * 这类跟人走的东西，换匿名就等于把功能弄坏 —— 明确排除，不为省一次请求去动它。
 */
const PERSONAL_GET: readonly RegExp[] = [
  /^\/user(\/.*)?$/,
  /^\/user\/starred\/[^/]+\/[^/]+$/,
  /^\/repos\/[^/]+\/[^/]+\/(subscription|collaborators|invitations|actions\/.*)$/,
  /^\/notifications(\/.*)?$/,
  /^\/repos\/[^/]+\/[^/]+\/(issues|pulls)(\?.*)?$/,
]

/** 去掉 query 与结尾斜杠，只留路径 */
function pathOf(path: string): string {
  const noQuery = path.split('?')[0] ?? ''
  const trimmed = noQuery.replace(/\/+$/, '')
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`
}

/**
 * 这条 GET 能不能匿名发。
 *
 * 三个条件同时成立才为真：
 * ① 是 GET（写操作必须带身份，匿名发就是 401）；
 * ② 命中公开清单；
 * ③ 没命中个人清单 —— 个人清单优先，宁可多用一次令牌，也不要发出一个必然失败的请求。
 *
 * @param tokenId 账号 id。传 null / 空表示「本来就没登录」，直接返回 false：
 *                没有令牌可省，也不需要「降级到匿名」这条路。
 */
export function canGoAnonymous(method: string, path: string, tokenId?: string | null): boolean {
  if (method.toUpperCase() !== 'GET') return false
  if (!tokenId) return false
  const p = pathOf(path)
  if (PERSONAL_GET.some((re) => re.test(p))) return false
  return PUBLIC_GET.some((re) => re.test(p))
}

/** 匿名尝试失败后，哪些状态码说明「这条路走不通，换令牌」 */
export function shouldRetryWithToken(status: number | undefined): boolean {
  // 404：私有仓库或不存在（匿名看不见）；401：接口要求身份；403：可能要求登录或被限流
  return status === 401 || status === 403 || status === 404
}

/** 用掉的额度。配额面板要把两份分开说，混在一起只会让人以为配额坏了 */
export interface Quota {
  /** 带令牌的请求 */
  token: { remaining: number; limit: number; resource: 'core' | 'search' } | null
  /** 匿名请求 */
  anon: { remaining: number; limit: number; resource: 'core' | 'search' } | null
}

/**
 * 一条响应带来的额度更新。
 *
 * 分开记的原因：`/search/*` 与核心接口是**两份**额度，以前只看 x-ratelimit-*
 * 会把搜索剩下的 28 次显示成核心的 4900，看着像没扣。响应头里
 * `x-ratelimit-resource` 会明说这是哪一份，没有这个头的老镜像就按路径推。
 */
export function quotaUpdate(
  headers: Headers,
  anonymous: boolean,
  path: string,
): Quota | null {
  const limit = headers.get('x-ratelimit-limit')
  const remaining = headers.get('x-ratelimit-remaining')
  if (!limit || !remaining) return null
  const hed = headers.get('x-ratelimit-resource')
  const resource: 'core' | 'search' =
    hed === 'search' || (!hed && pathOf(path).startsWith('/search/')) ? 'search' : 'core'
  const entry = { remaining: Number(remaining), limit: Number(limit), resource }
  return anonymous
    ? { token: null, anon: entry }
    : { token: entry, anon: null }
}

/** 合并两次更新：只覆盖被更新的那一半，另一半保持原样 */
export function mergeQuota(prev: Quota, next: Quota | null): Quota {
  if (!next) return prev
  return { token: next.token ?? prev.token, anon: next.anon ?? prev.anon }
}
