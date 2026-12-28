/**
 * 内置浏览器（系统 WebView 内核）的 JS 通道。
 *
 * 背景：Wear OS 通常没有预装浏览器，`ACTION_VIEW` 解析不到任何 Activity。
 * Capacitor 的 Browser 插件底层还是 startActivity，抛出的
 * ActivityNotFoundException 在 Java 侧被吞掉 —— 用户点外链就是「没反应」。
 * 原生侧补了一块 InAppBrowserActivity（android/.../InAppBrowserActivity.java），
 * 这里负责在跳转之前问一句「系统到底能不能接」。
 *
 * 为什么不像以前那样直接调用、失败了再 catch：
 * `Browser.open()` 在部分 ROM 上不会 reject，而是静默失败；先问
 * `canOpen` 是确定性的。插件缺失（老版本壳）时按「能开」处理，
 * 保证升级前后行为一致。
 */
import { callHarmony } from './harmony'
import { can, isHarmony, isNativeShell } from './platform'
import { capPlugin } from './platform/capacitor'

// update.ts 一直从这里取，保持导出位置不变
export { isNativeShell }

interface InAppBrowserBridge {
  canOpen(o: { url: string }): Promise<{ web: boolean; system: boolean }>
  open(o: { url: string; dark: boolean }): Promise<{ opened: boolean }>
}

const InAppBrowser = capPlugin<InAppBrowserBridge>('InAppBrowser')

/** 系统打不开时怎么办 */
export type OpenFallback = 'inApp' | 'none'

/** 最终由谁来打开 */
export type OpenRoute = 'system' | 'inApp' | 'none'

/**
 * 纯函数，决策全部在这里，方便单测。
 *
 * 「系统能开」永远优先：装了浏览器的手机不该被内置内核抢走 —— Chrome 有
 * 密码管理器、扩展和正常的下载能力，WebView 都没有。
 */
export function routeFor(system: boolean, fallback: OpenFallback): OpenRoute {
  if (system) return 'system'
  return fallback === 'inApp' ? 'inApp' : 'none'
}

/**
 * 系统里有没有能打开这个地址的应用。
 *
 * 插件调用失败时返回 true（当作能开）：这是老壳的情况，此时也没有内置
 * 浏览器可用，按旧行为把地址交给系统至少还有一次机会。
 */
export async function systemCanOpen(url: string): Promise<boolean> {
  // 鸿蒙的系统浏览器是 startAbility 解析，前端问不到结果；
  // 按「能开」处理，真失败的话 openInAppBrowser 那边会 reject 并提示
  if (isHarmony()) return true
  try {
    const r = await InAppBrowser.canOpen({ url })
    return !!r?.system
  } catch {
    return true
  }
}

/** 用内置内核打开。非原生环境退回新标签页，便于网页端调试 */
export async function openInAppBrowser(url: string, dark = true): Promise<void> {
  /*
   * 鸿蒙没有 Capacitor 的 InAppBrowser 插件，也没有内置浏览器 Activity。
   * 直接交给系统浏览器：ArkWeb 里 `window.open` 会被 Web 组件拦成新窗口，
   * 而我们没有第二个窗口的概念（和桌面壳一致）。
   */
  if (isHarmony()) {
    await callHarmony('browser', 'open', { url })
    return
  }
  if (!can('inAppBrowser')) {
    globalThis.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await InAppBrowser.open({ url, dark })
}
