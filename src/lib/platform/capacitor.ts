/**
 * 门面里唯一 import `@capacitor/*` 的地方。
 *
 * 业务模块一律不直接碰 Capacitor：插件从这里取（capPlugin），
 * 平台判断从 ./index 取（can / shellKind）。这样「平台差异只出现在门面层」
 * 才是一句能 grep 出来的事实，而不是约定。
 *
 * 为什么还要绕一层而不是直接 re-export：这里要做两件 Capacitor 不做的事 ——
 *   1. 优先读 `globalThis.Capacitor`。原生壳会把 Capacitor 挂到 window 上，
 *      单测注入的也是这个位置；只读模块单例的话，`vi.stubGlobal('Capacitor', ...)`
 *      之类的手段全部失效，想验「原生端行为」就得去改模块内部状态。
 *   2. 把插件回调统一成「返回一个同步的取消函数」。Capacitor 的 addListener
 *      返回 Promise<handle>，页面在 Promise 落地前被卸载时得自己防泄漏；
 *      这层把「取消先于注册」的情况吃掉，调用方不必再写 disposed 标记。
 */
import { App as CapApp } from '@capacitor/app'
import { Clipboard } from '@capacitor/clipboard'
import { Capacitor, registerPlugin } from '@capacitor/core'

interface CapacitorGlobal {
  getPlatform?: () => string
  isNativePlatform?: () => boolean
}

function capGlobal(): CapacitorGlobal | undefined {
  return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor
}

/**
 * 当前 Capacitor 认的平台。
 *
 * 只有 `isNativePlatform()` 没有 `getPlatform()` 时按 android 处理：
 * 本项目目前只出 Android 包，这种注入形状只出现在测试与老壳里。
 */
export function capacitorPlatform(): string {
  const cap = capGlobal()
  if (cap && typeof cap.getPlatform === 'function') return cap.getPlatform()
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return 'android'
  try {
    const p = Capacitor.getPlatform()
    if (typeof p === 'string' && p) return p
  } catch {
    // 注入的形状里没有 getPlatform（老壳 / 单测替身），走下面的兜底
  }
  return Capacitor.isNativePlatform() ? 'android' : 'web'
}

/** 是不是跑在 Capacitor 原生壳里（网页与桌面壳恒为 false） */
export function isCapacitorNative(): boolean {
  const cap = capGlobal()
  if (cap && typeof cap.isNativePlatform === 'function') return cap.isNativePlatform()
  return Capacitor.isNativePlatform()
}

/** 取一个原生插件。网页端拿到的是 Capacitor 的代理，调用时才抛「未实现」 */
export function capPlugin<T>(name: string): T {
  return registerPlugin<T>(name)
}

/** 订阅前后台切换，返回取消函数 */
export function addAppStateListener(cb: (isActive: boolean) => void): Promise<() => void> {
  return CapApp.addListener('appStateChange', ({ isActive }) => cb(isActive)).then(
    (handle) => () => void handle.remove(),
  )
}

/** 订阅物理返回键（Android；iOS 没有这个键，Capacitor 也不会发） */
export function addBackButtonListener(cb: () => void): Promise<() => void> {
  return CapApp.addListener('backButton', () => cb()).then((handle) => () => void handle.remove())
}

export function capExitApp(): Promise<void> {
  return CapApp.exitApp()
}

export async function capReadClipboard(): Promise<string> {
  const res = await Clipboard.read()
  return res.value ?? ''
}

export function capWriteClipboard(text: string): Promise<void> {
  return Clipboard.write({ string: text }).then(() => undefined)
}
