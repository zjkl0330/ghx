/**
 * 这个页面跑在什么壳里。
 *
 * 改之前，判断散在三处，写法各不相同：
 *
 *   - `inapp-browser.ts` 自己有一份 `isNativeShell()`（只看 Capacitor）；
 *   - `trends.ts` 里又有一份私有的同名函数（从 globalThis 摸 Capacitor）；
 *   - `App.tsx` 到处直接写 `Capacitor.isNativePlatform()`。
 *
 * 三份的语义都是「是不是 Android / iOS 原生壳」。现在多了一个壳（鸿蒙），
 * 如果继续各写各的，就得改三遍、而且早晚有一处漏掉 —— 漏掉的那处表现是
 * 「鸿蒙上某个按钮按下去没反应」，最难查。
 *
 * 所以统一到这里：一个 `shellKind()` 给出五种之一，其余判断都从它推。
 *
 * 两个外部标记：
 *   - `window.__ghxHarmony`：鸿蒙 ArkWeb 壳在页面脚本之前注入（见 harmony/）；
 *   - `window.ghxDesktop`：Electron 的 preload 注入。
 * 桌面**不算**原生壳：桌面上的「检查更新」「APK 下载」另有逻辑，不能当成手机。
 */
import { Capacitor } from '@capacitor/core'

export type ShellKind = 'web' | 'android' | 'ios' | 'desktop' | 'harmony'

/** 判定用的最小环境，抽出来是为了让纯函数可测 */
export interface ShellEnv {
  /** 鸿蒙壳注入的标记 */
  harmony?: boolean
  /** Electron preload 的 desktop 标记 */
  desktop?: boolean
  /** Capacitor 认出的平台 */
  platform?: string
}

/**
 * 纯判定。
 *
 * 顺序有讲究：鸿蒙的 Web 组件里 `Capacitor.getPlatform()` 会返回 `web`
 * （ArkWeb 既没有 androidBridge 也没有 webkit.messageHandlers），
 * 所以必须先认鸿蒙标记，否则永远判不出来。
 */
export function shellKindOf(env: ShellEnv): ShellKind {
  if (env.harmony === true) return 'harmony'
  if (env.desktop === true) return 'desktop'
  if (env.platform === 'android') return 'android'
  if (env.platform === 'ios') return 'ios'
  return 'web'
}

/**
 * 当前平台。
 *
 * 先看 `globalThis.Capacitor`，再退回模块单例。理由不是「多一层保险」：
 * 原生壳会把 Capacitor 挂到 window 上，而单测里注入的也是这个位置 ——
 * 只读模块单例的话，`vi.stubGlobal('Capacitor', ...)` 之类的手段全部失效，
 * 想验「原生端文案」就得去改模块的内部状态。
 *
 * 只有 `isNativePlatform()` 没有 `getPlatform()` 时按 android 处理：
 * 本项目目前只出 Android 包，这种注入形状只出现在测试与老壳里。
 */
function currentPlatform(): string {
  const g = globalThis as {
    Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean }
  }
  const cap = g.Capacitor
  if (cap && typeof cap.getPlatform === 'function') return cap.getPlatform()
  if (cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) return 'android'
  return Capacitor.getPlatform()
}

/** 读真实环境 */
export function shellKind(): ShellKind {
  const g = globalThis as {
    __ghxHarmony?: { native?: boolean }
    ghxDesktop?: { desktop?: boolean }
  }
  return shellKindOf({
    harmony: g.__ghxHarmony?.native === true,
    desktop: g.ghxDesktop?.desktop === true,
    platform: currentPlatform(),
  })
}

/**
 * 是不是「装在系统里的应用」—— Android / iOS / 鸿蒙。
 *
 * 桌面不算：窗口里没有系统 WebView，也没有 APK 这套东西。
 * 用到它的地方几乎都是「手机上才有的能力」：APK 更新、沉浸式状态栏、
 * 系统下载目录、内置浏览器兜底。鸿蒙与 Android 在这几件事上性质相同，
 * 所以归到一起。
 */
export function isNativeShell(): boolean {
  const k = shellKind()
  return k === 'android' || k === 'ios' || k === 'harmony'
}

/** 鸿蒙壳 */
export function isHarmony(): boolean {
  return shellKind() === 'harmony'
}
