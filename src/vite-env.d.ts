/// <reference types="vite/client" />

/** 构建时由 vite.config.ts 的 define 注入，来源是 package.json 的 version */
declare const __APP_VERSION__: string

/**
 * 构建版本：`full`（默认，带内置字体）/ `mini`（手表包，无字体）。
 * 由 `vite build --mode mini` 决定，见 vite.config.ts 的 editionPlugin。
 * 声明成 `string` 而不是联合类型，是为了让 `typeof` 兜底在测试环境下也能写。
 */
declare const __GHX_EDITION__: string

/**
 * 桌面壳（electron/preload.cjs）注入的标记。
 * 网页与 Android 上不存在，所以一律可选。
 */
interface Window {
  ghxDesktop?: {
    desktop: true
    platform: string
    electron: string
    chrome: string
    /**
     * 云盘同步的出口。WebDAV 服务器不放行 CORS，浏览器里 fetch 一定被拦，
     * 桌面版把请求交给主进程的 net.fetch（Node 侧没有同源策略）。
     */
    davRequest?: (req: {
      url: string
      method: string
      headers: Record<string, string>
      body?: string
    }) => Promise<{ status: number; text: string }>
  }
}
