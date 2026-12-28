/**
 * 把 GitHub 网页地址交给 GitHub App。
 *
 * 早先的做法是：原生端把 WebView 地址改成 `https://github.com/...`，由 Capacitor 的
 * `Bridge.launchIntent()` 转成隐式 ACTION_VIEW，让系统在 GitHub App 与浏览器之间挑。
 * 问题是系统的 App Links 默认处理者可能不是 GitHub App（选择被禁用、或用户选过浏览器），
 * 于是点了只进浏览器、甚至弹系统选择器 —— 装了 GitHub App 也用不上。
 *
 * 现在原生端优先走自写的 `GithubApp` 插件：显式指定 `com.github.android` 发 VIEW Intent，
 * 确认能解析才发起；插件不可用或明确没打开时，退回原来的隐式跳转兜底。
 * 桌面壳（Electron）没有 GitHub App，只有浏览器 —— 调用方据此换文案。
 */

import { can } from './platform'
import { capPlugin } from './platform/capacitor'

/** 原生插件 `GithubApp`（见 android/.../GithubAppPlugin.java） */
interface GithubAppBridge {
  open(options: { url: string }): Promise<{ opened?: boolean; package?: string }>
}

const GithubApp = capPlugin<GithubAppBridge>('GithubApp')

/** 只认这两个主机。别的地址交出去等于把系统 Intent 当跳板 */
const HOSTS = new Set(['github.com', 'gist.github.com'])

/** GitHub 的 owner / repo 只由字母数字与 `._-` 组成；`.` `..` 这种要靠下面的判空单独挡 */
const SEGMENT = /^[\w.-]+$/

/**
 * 是不是一个能交给系统的 GitHub 地址。
 *
 * 必须卡死：这条路上 `location.assign()` 拿到的字符串会原样进 WebView 地址栏，
 * 放行 `javascript:` 就等于给自己开一个脚本执行口子。
 */
export function isGithubWebUrl(raw: string): boolean {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return false
  }
  // 只认 https：http 过不了 App Links 校验，Android 9+ 还默认禁明文
  if (u.protocol !== 'https:') return false
  // 带 userinfo 的地址看着像 GitHub，实际可能被解析器读成别的主机，和原生侧一样挡掉
  if (u.username || u.password) return false
  if (!HOSTS.has(u.hostname.toLowerCase())) return false
  // 光有域名不够：/ 或空路径打开的是首页，交给系统没意义
  return u.pathname.length > 1
}

/** `owner/name` → `https://github.com/owner/name`；名字不合法返回 null（不给系统拼坏地址） */
export function repoWebUrl(fullName: string): string | null {
  const parts = fullName.trim().split('/')
  if (parts.length !== 2) return null
  const [owner, name] = parts
  if (!SEGMENT.test(owner) || !SEGMENT.test(name)) return null
  // `..` 能过正则，但拼出来是路径穿越；GitHub 也不允许纯点号的名字
  if (/^\.+$/.test(owner) || /^\.+$/.test(name)) return null
  return `https://github.com/${owner}/${name}`
}

/**
 * 这台机器上「可能唤起 GitHub App」吗。
 *
 * 安卓原生与手机浏览器都可能（Chrome 也认 App Links），只有 Electron 桌面壳不行。
 */
export function hasGithubApp(): boolean {
  if (typeof window === 'undefined') return false
  return window.ghxDesktop?.desktop !== true
}

function isNative(): boolean {
  return can('githubApp')
}

/**
 * 交出跳转。返回 false 表示地址不合法、或浏览器把新标签拦了。
 *
 * 原生端优先显式唤起 GitHub App；插件没装或报告没打开时退回隐式 ACTION_VIEW。
 * 隐式那条路没法知道系统最终开了 App 还是浏览器，所以兜底成功后仍按「已交给系统」算。
 */
export async function openInGithubApp(url: string): Promise<boolean> {
  if (!isGithubWebUrl(url)) return false
  if (isNative()) {
    try {
      const res = await GithubApp.open({ url })
      if (res?.opened) return true
    } catch {
      // 插件缺失或原生层拒绝时走兜底，不让点击变成没反应
    }
    // 这次导航会被 BridgeWebViewClient 拦下并转成 ACTION_VIEW，页面本身不会跳走
    globalThis.location.assign(url)
    return true
  }
  // 不能带 `noopener` 特性：带了之后 window.open 的返回值恒为 null，
  // 就分不清「被拦了」还是「开成了」。改成开完再把 opener 掐掉。
  const w = globalThis.open(url, '_blank')
  if (w) {
    try {
      w.opener = null
    } catch {
      // 已经跨域时浏览器自己就置空了，设不进去不算失败
    }
  }
  return !!w
}
