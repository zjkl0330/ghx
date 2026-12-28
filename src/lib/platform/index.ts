/**
 * 平台门面的对外入口。
 *
 * 上层只从这里问两件事：**我在什么壳里**（shellKind）和**这个壳能不能做某事**（can）。
 * 要执行就走下面这几个动作封装 —— 它们把三条完全不同的通道收在一次判断里：
 *
 *   · Android / iOS → Capacitor 插件（见 ./capacitor）
 *   · 鸿蒙        → ArkWeb 自己的一套桥（见 ../harmony）
 *   · 网页 / 桌面  → 降级：能做的用 DOM（新标签页、execCommand），不能做的抛可读错误
 *
 * 判断顺序沿用老规矩：鸿蒙标记最先认，否则 ArkWeb 里永远判成 web。
 */
import { callHarmony, onHarmonyBack } from '../harmony'
import {
  addAppStateListener,
  addBackButtonListener,
  capExitApp,
  capReadClipboard,
  capWriteClipboard,
  capacitorPlatform,
  isCapacitorNative,
} from './capacitor'
import {
  canOn,
  CapabilityError,
  shellKindOf,
  type Capability,
  type ShellKind,
} from './types'

export type { Capability, ShellKind } from './types'
export {
  CAPABILITY_LABEL,
  CAPABILITY_SUPPORT,
  SHELL_LABEL,
  canOn,
  shellKindOf,
  unsupportedText,
  CapabilityError,
} from './types'

/** 当前壳 */
export function shellKind(): ShellKind {
  const g = globalThis as {
    __ghxHarmony?: { native?: boolean }
    ghxDesktop?: { desktop?: boolean }
  }
  return shellKindOf({
    harmony: g.__ghxHarmony?.native === true,
    desktop: g.ghxDesktop?.desktop === true,
    platform: capacitorPlatform(),
  })
}

/**
 * 是不是「装在系统里的应用」—— Android / iOS / 鸿蒙。
 *
 * 桌面不算：窗口里没有系统 WebView，也没有 APK 这套东西。
 */
export function isNativeShell(): boolean {
  const k = shellKind()
  return k === 'android' || k === 'ios' || k === 'harmony'
}

/** 鸿蒙壳 */
export function isHarmony(): boolean {
  return shellKind() === 'harmony'
}

/** 上报 / 展示用的平台名，口径与 shellKind 一致 */
export function platformLabel(): string {
  return shellKind()
}

/** 当前壳能不能做这件事 */
export function can(cap: Capability): boolean {
  return canOn(shellKind(), cap)
}

/**
 * 订阅前后台切换。
 *
 * 只有 Capacitor 两个壳有这条事件；网页与桌面用 `visibilitychange`，
 * 那条在各页面自己接（没法统一成 appState 语义：最小化窗口不算进后台）。
 */
export function onAppStateChange(cb: (isActive: boolean) => void): () => void {
  if (!can('appState')) return () => {}
  return subscribeGuarded(() => addAppStateListener(cb))
}

/**
 * 订阅系统返回键。
 *
 * Android 走 Capacitor，鸿蒙走 ArkTS 的 onBackPress 转发；其余壳装不上。
 */
export function onBackPressed(cb: () => void): () => void {
  if (isHarmony()) return onHarmonyBack(cb)
  if (!can('hardwareBack')) return () => {}
  return subscribeGuarded(() => addBackButtonListener(cb))
}

/**
 * 退到系统。
 *
 * 网页里没有「退出 App」这回事，调用方该先用 `can('exitApp')` 判一下再换文案；
 * 这里也挡一次，免得某个入口漏判之后按下去毫无反应。
 */
export async function exitApp(): Promise<void> {
  if (isHarmony()) {
    await callHarmony('app', 'exit')
    return
  }
  if (!can('exitApp')) throw new CapabilityError(shellKind(), 'exitApp')
  await capExitApp()
}

/** 读剪贴板。Web/桌面不接：读它要用户手势与安全上下文，探测会弹出权限框 */
export async function readClipboardText(): Promise<string> {
  if (!can('clipboardRead')) throw new CapabilityError(shellKind(), 'clipboardRead')
  return capReadClipboard()
}

/**
 * 写剪贴板的原生通道；没有就返回 undefined，由 ../clipboard 依次降级到
 * `navigator.clipboard` 与 `execCommand`。
 *
 * 鸿蒙的 ArkWeb 加载的是 `resource://rawfile`，不是安全上下文，
 * `navigator.clipboard` 通常是 undefined —— 那边只有自己的桥能走。
 */
export function clipboardNativeWriter(): ((text: string) => Promise<void>) | undefined {
  if (isHarmony()) {
    return (text) => callHarmony('clipboard', 'write', { text }).then(() => undefined)
  }
  if (isCapacitorNative() && can('clipboardWrite')) {
    return (text) => capWriteClipboard(text)
  }
  return undefined
}

/**
 * 把「异步注册的监听」包成同步取消。
 *
 * 取消先于注册到达时，等 handle 落地后立刻摘掉 —— 否则页面卸载时
 * 那个监听会一直挂在 Bridge 上，下一轮 `backButton` 会调到已经死掉的组件。
 */
function subscribeGuarded(attach: () => Promise<() => void>): () => void {
  let off: (() => void) | null = null
  let cancelled = false
  void attach()
    .then((remove) => {
      if (cancelled) remove()
      else off = remove
    })
    .catch(() => {
      // 老壳没有这个插件：当作收不到，调用方本来就得容错
    })
  return () => {
    cancelled = true
    off?.()
    off = null
  }
}
