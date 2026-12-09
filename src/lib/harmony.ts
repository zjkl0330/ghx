/**
 * 鸿蒙（HarmonyOS / ArkWeb）壳的 JS 这一侧。
 *
 * 为什么自己定一套协议，而不是复用 Capacitor 的：
 * Capacitor 的 WebView 桥绑定在 `androidBridge`（Android）与
 * `webkit.messageHandlers.bridge`（iOS）上，鸿蒙的 ArkWeb 两个都没有。
 * 硬造一个假的 `androidBridge` 能让 `isNativePlatform()` 返回 true，
 * 但接下来所有插件调用都会按 Capacitor 的 callbackId 协议发出去 ——
 * 那套协议没有文档、版本间还改过，ArkTS 侧照着重写一遍，等于把一个
 * 没人维护的协议复制到新平台上。这里只做我们真正需要的五件事（见下），
 * 协议只有一条：`call(id, plugin, method, argsJson)`，结果回传一条
 * `__ghxHarmonyResult(id, ok, payloadJson)`。
 *
 * ArkTS 侧对应文件：`harmony/entry/src/main/ets/bridge/GhxBridge.ets`。
 * 注入方式：`registerJavaScriptProxy({ object, name: '__ghxNative', methodList: ['call'] })`。
 *
 * 已实现的插件（ArkTS 侧）：
 *   - `browser.open`  { url }       → 交给系统浏览器
 *   - `clipboard.write` { text }    → 系统剪贴板
 *   - `app.exit`                    → 退出应用
 *   - `statusbar.theme` { dark }    → 状态栏深浅色（可选，失败不抛）
 *
 * 返回键不在这里：系统返回由 ArkTS 的 `onBackPress` 调 `window.__ghxHarmonyBack()`，
 * 前端订阅 `onHarmonyBack` 收（见 App.tsx）。
 */

/** ArkTS 侧注入的对象 */
export interface HarmonyHost {
  native: true
  call: (id: number, plugin: string, method: string, argsJson: string) => void
}

/** 单次调用等多久算超时。ArkWeb 的 runJavaScript 偶尔会丢一次回调，不能让 Promise 永挂 */
export const HARMONY_TIMEOUT_MS = 8000

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: ReturnType<typeof setTimeout>
}

let seq = 0
let hooked = false
const pending = new Map<number, Pending>()
const backHandlers = new Set<() => void>()

/** 读注入的对象；不在鸿蒙壳里返回 null */
export function harmonyHost(): HarmonyHost | null {
  const g = globalThis as { __ghxNative?: HarmonyHost }
  const host = g.__ghxNative
  if (!host || typeof host.call !== 'function') return null
  return host
}

/**
 * 装回调与返回钩子。
 *
 * 只装一次：页面里可能同时有几个调用方，重复覆盖 `__ghxHarmonyResult`
 * 会让先发的请求永远等不到结果。
 */
function install(): void {
  if (hooked) return
  hooked = true
  const g = globalThis as {
    __ghxHarmonyResult?: (id: number, ok: boolean, payloadJson: string) => void
    __ghxHarmonyBack?: () => void
  }

  g.__ghxHarmonyResult = (id, ok, payloadJson) => {
    const p = pending.get(id)
    if (!p) return // 超时之后才回来的结果，丢掉
    pending.delete(id)
    clearTimeout(p.timer)
    if (!ok) {
      p.reject(new Error(errorText(payloadJson)))
      return
    }
    p.resolve(parsePayload(payloadJson))
  }

  // 系统返回键：ArkTS 的 onBackPress 里 runJavaScript 调这个
  g.__ghxHarmonyBack = () => {
    for (const h of backHandlers) h()
  }
}

/** 错误体可能是 { message } 或裸字符串，两种都读 */
function errorText(payloadJson: string): string {
  const v = parsePayload(payloadJson)
  if (typeof v === 'string' && v) return v
  if (v && typeof v === 'object' && 'message' in v) return String((v as { message: unknown }).message)
  return '鸿蒙原生调用失败'
}

function parsePayload(payloadJson: string): unknown {
  if (!payloadJson) return null
  try {
    return JSON.parse(payloadJson)
  } catch {
    // 原生侧偶尔直接回一段文本（比如异常栈），不要因为不是 JSON 就吞掉
    return payloadJson
  }
}

/**
 * 调一个原生方法。
 *
 * 不在鸿蒙壳里时直接 reject —— 调用方都在 `if (isHarmony())` 分支里，
 * 走到这里说明判断漏了，静默 resolve 会让缺陷藏起来。
 */
export function callHarmony<T = unknown>(
  plugin: string,
  method: string,
  args: unknown = null,
  timeoutMs: number = HARMONY_TIMEOUT_MS,
): Promise<T> {
  const host = harmonyHost()
  if (!host) return Promise.reject(new Error('不在鸿蒙壳里'))
  install()

  const id = ++seq
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(new Error(`${plugin}.${method} 超过 ${timeoutMs}ms 没有回应`))
    }, timeoutMs)

    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })

    try {
      host.call(id, plugin, method, JSON.stringify(args ?? null))
    } catch (err) {
      // 同步抛错（比如原生对象被回收）时别留下一条 pending
      pending.delete(id)
      clearTimeout(timer)
      reject(err instanceof Error ? err : new Error(String(err)))
    }
  })
}

/**
 * 订阅系统返回键。
 *
 * 鸿蒙没有 Capacitor 的 `backButton` 事件，ArkTS 侧 `onBackPress` 固定返回 true
 * （把事件接住），是否真的退出由这里决定：前端处理不了时调 `app.exit`。
 */
export function onHarmonyBack(cb: () => void): () => void {
  install()
  backHandlers.add(cb)
  return () => {
    backHandlers.delete(cb)
  }
}

/** 仅供测试：清掉模块内的状态 */
export function __resetHarmonyForTest(): void {
  pending.clear()
  backHandlers.clear()
  seq = 0
  hooked = false
  const g = globalThis as { __ghxHarmonyResult?: unknown; __ghxHarmonyBack?: unknown }
  delete g.__ghxHarmonyResult
  delete g.__ghxHarmonyBack
}
