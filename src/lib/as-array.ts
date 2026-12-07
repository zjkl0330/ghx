/**
 * 列表响应的兜底。
 *
 * 为什么需要它（v1.8.2 修的一类白屏）：`request()` 对「HTTP 200 但体不是 JSON」
 * 的处理是交给 `safeJson` —— 它把解析失败包成 `{ message: '...' }`，不再抛错
 * （对错误提示是好事：用户在红条里看到的是代理回的正文，而不是 "Unexpected token"）。
 *
 * 但那些函数写的是 `return data ?? []`：`{}` 不是 nullish，于是原样交给界面。
 * 调用方一展开（`[...list]`）就抛 `TypeError: e is not iterable`，
 * 分支页实测直接变成一行「e is not iterable / 重试」。同类写法有二十多处，
 * 这里收成一个入口，新接口一律走它。
 *
 * 触发条件在真实网络里并不罕见：
 * - 代理 / 加速站把自己返回的限流页、登录页当成 200 的 JSON 透传；
 * - 镜像对某个端点未实现，回 `{}` 或 `{"message":"Not Found"}`；
 * - WebView 里被运营商劫持注入一段 HTML（`safeJson` 会包成 message）。
 */

/**
 * 保证拿到数组。已经是数组就原样返回（不复制：调用方多半还要自己排一次序），
 * 其它任何东西 —— null / undefined / `{}` / 字符串 / 数字 —— 一律当空。
 *
 * 不抛错是硬要求：这是「列表拉不到」而不是「App 坏了」，
 * 界面该显示空态与重试，而不是一个字都看不懂的 TypeError。
 */
export function asArray<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : []
}

/**
 * 这次响应「本来该是列表、但不是」时抛出的人话错误。
 *
 * `asArray` 把 `{}` 静默变成空列表，对页面渲染是对的（不崩、给空态），
 * 但首页那类「一进来就该有内容」的页面，空列表会被读成「你的账号没有仓库」——
 * 用户会去改令牌、重装，而不是换个网络。所以列表函数在**明确不是数组**时
 * 再抛一个可读错误，红条里就能说清楚是谁的问题。
 *
 * 注意：`null` / `undefined`（空响应体）不抛 —— 那是「真没有」，交给空态。
 */
export class NotAListError extends Error {
  readonly notAList = true
  constructor(readonly path: string, readonly body: unknown) {
    super(
      `服务端返回的不是列表（${path}）。多半是加速站或代理把限流页、登录页当成正常响应透传了，` +
        `不是你的账号有问题 —— 换条线路或稍后重试。`,
    )
    this.name = 'NotAListError'
  }
}

/** 响应体存在、却不是数组 —— 也就是「安全 JSON 解析出来一个对象」。 */
export function isNotAList(v: unknown): boolean {
  return v != null && !Array.isArray(v)
}

export function isNotAListError(e: unknown): e is NotAListError {
  return !!e && typeof e === 'object' && (e as NotAListError).notAList === true
}

/**
 * 列表函数的标准写法：是数组就用，空响应给空列表，其它（对象 / 字符串 / 数字）抛人话错误。
 *
 * 为什么不像 `asArray` 那样一律静默：这两个需求的区别在页面语义，不在数据形状。
 * - 首页 / 星标 / 发行版列表：「一条都没有」与「拿不到」是两种事，必须分开；
 * - 分支 / 标签这种列完就没的：空态足够，多弹红条只是噪音（v1.8.2 的处理是对的）。
 */
export function requireArray<T>(v: unknown, path: string): T[] {
  if (Array.isArray(v)) return v as T[]
  if (v == null) return []
  throw new NotAListError(path, v)
}

