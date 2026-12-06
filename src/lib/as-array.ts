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
