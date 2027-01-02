/**
 * 平台门面的判定表（R10 平台门面 + N18 三端能力矩阵）。
 *
 * 这个文件只做纯判断：不 import Capacitor、不碰 DOM。
 * 「这个壳能不能做某件事」的答案全部写在一张表里；要真正调用时，
 * 插件从 ./capacitor 取，事件从 ./index 订阅。
 *
 * 为什么要有这张表：改之前判断散在十来个模块里，写法各不相同
 * （`Capacitor.isNativePlatform()`、从 globalThis 摸 Capacitor、`isNativeShell()`、
 * `window.ghxDesktop?.desktop`）。少写一处，表现不是报错，而是
 * 「某个壳上按钮按下去没反应」—— 最难查的一类缺陷。
 *
 * 矩阵的口径：有实现通道就算 ✓，**不代表一定成功**。剪贴板读、系统文件面板、
 * 安装器都可能因系统权限被拒而失败，那属于运行时错误，由调用方按自己的文案处理。
 *
 *              android  ios  harmony  desktop  web
 * 前后台事件      ✓      ✓      -        -       -     网页/桌面用 visibilitychange，另走一条
 * 系统返回键      ✓      -      ✓        -       -
 * 退出应用        ✓      ✓      ✓        -       -
 * 写剪贴板        ✓      ✓      ✓        ✓       ✓
 * 读剪贴板        ✓      ✓      -        -       -     Web 读要用户手势与安全上下文，不主动探
 * 系统文件面板    ✓      ✓      -        -       -
 * 内置浏览器      ✓      ✓      -        -       -
 * GitHub App      ✓      ✓      -        -       -
 * 应用内下载      ✓      ✓      -        -       -
 * 拉起安装器      ✓      -      -        -       -     APK 是 Android 专属
 * 沉浸式系统栏    ✓      -      -        -       -
 * 本机应用列表    ✓      -      -        -       -     iOS 拿不到，见 N9
 * 原生 HTTP       ✓      ✓      -        ✓       -     桌面目前只有 davRequest 一条，N1/R4 接传输层
 */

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
 * 所以必须先认鸿蒙标记，否则永远判不出来。桌面标记排在鸿蒙之后：
 * 一个页面不会同时是两者，但顺序写死能避免将来注入时序出问题。
 */
export function shellKindOf(env: ShellEnv): ShellKind {
  if (env.harmony === true) return 'harmony'
  if (env.desktop === true) return 'desktop'
  if (env.platform === 'android') return 'android'
  if (env.platform === 'ios') return 'ios'
  return 'web'
}

/** 门面认得的能力。新增一项 = 表里加一行 + 至少一个真实调用点 */
export type Capability =
  | 'appState'
  | 'hardwareBack'
  | 'exitApp'
  | 'clipboardWrite'
  | 'clipboardRead'
  | 'fileExport'
  | 'inAppBrowser'
  | 'githubApp'
  | 'nativeDownload'
  | 'apkInstall'
  | 'immersive'
  | 'installedApps'
  | 'nativeHttp'

const ALL: readonly ShellKind[] = ['android', 'ios', 'harmony', 'desktop', 'web']

/**
 * 能力 → 支持它的壳。
 *
 * 导出是为了让单测直接对着表断言（每个能力都要有答案、桌面不能有手机专属能力），
 * 运行时代码一律走 can()。
 */
export const CAPABILITY_SUPPORT: Record<Capability, readonly ShellKind[]> = {
  appState: ['android', 'ios'],
  hardwareBack: ['android', 'harmony'],
  exitApp: ['android', 'ios', 'harmony'],
  clipboardWrite: ALL,
  clipboardRead: ['android', 'ios'],
  fileExport: ['android', 'ios'],
  inAppBrowser: ['android', 'ios'],
  githubApp: ['android', 'ios'],
  nativeDownload: ['android', 'ios', 'desktop'],
  apkInstall: ['android'],
  immersive: ['android'],
  installedApps: ['android'],
  nativeHttp: ['android', 'ios', 'desktop'],
}

/** 这个壳有没有这条通道 */
export function canOn(kind: ShellKind, cap: Capability): boolean {
  return CAPABILITY_SUPPORT[cap].includes(kind)
}

export const SHELL_LABEL: Record<ShellKind, string> = {
  android: '安卓版',
  ios: 'iOS 版',
  harmony: '鸿蒙版',
  desktop: '桌面版',
  web: '网页版',
}

export const CAPABILITY_LABEL: Record<Capability, string> = {
  appState: '前后台事件',
  hardwareBack: '系统返回键',
  exitApp: '退出应用',
  clipboardWrite: '写剪贴板',
  clipboardRead: '读剪贴板',
  fileExport: '系统文件面板',
  inAppBrowser: '内置浏览器',
  githubApp: 'GitHub App',
  nativeDownload: '应用内下载',
  apkInstall: '直接安装安装包',
  immersive: '沉浸式系统栏',
  installedApps: '读取本机应用',
  nativeHttp: '原生网络请求',
}

/** 给界面 / 错误提示用的一句中文；不要在别处自己拼 */
export function unsupportedText(kind: ShellKind, cap: Capability): string {
  return `当前环境（${SHELL_LABEL[kind]}）不支持${CAPABILITY_LABEL[cap]}`
}

/** 走到不该走的分支时抛这个，带上能力名方便上层分流 */
export class CapabilityError extends Error {
  readonly capability: Capability

  constructor(kind: ShellKind, cap: Capability) {
    super(unsupportedText(kind, cap))
    this.name = 'CapabilityError'
    this.capability = cap
  }
}
