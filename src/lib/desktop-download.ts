/**
 * 桌面壳的应用内下载（P2）。
 *
 * ⚠️ 未验证，且**默认不启用**：下面的封装已经就位，但下载面板仍然走
 * 原来的通道（手机原生 DownloaderPlugin / 桌面交给浏览器）。
 *
 * 为什么先不接线：主进程那边的 `dl:start` 没有在真实 Windows / macOS 上
 * 跑过 —— 大文件、断网、用户名带中文、同名覆盖这四种情况都还没有结论。
 * 一旦把 `nativeDownloadAvailable()` 改成就绪，坏的那天用户看到的是
 * 「下载失败」而不是「交给浏览器」，比没有这个功能更糟。
 *
 * 打开的顺序：真机跑通上面四种情况 → 在 `native-download.ts` 的
 * `nativeDownloadAvailable()` 里并上 `desktopDownloadAvailable()` →
 * 给 `innerDownload` 加桌面分支 → 再把这行注释删掉。
 */

export interface DesktopProgress {
  bytes: number
  total: number
}

export interface DesktopDownloadApi {
  download(o: {
    url: string
    fileName: string
    headers?: Record<string, string>
  }): Promise<{ path: string; bytes: number; ms: number }>
  cancelDownload(path: string): Promise<{ cancelled: boolean }>
  onDownloadProgress(cb: (p: DesktopProgress) => void): () => void
}

function api(): DesktopDownloadApi | null {
  const host = (globalThis as { ghxDesktop?: Partial<DesktopDownloadApi> }).ghxDesktop
  if (!host || typeof host.download !== 'function') return null
  return host as DesktopDownloadApi
}

/** 当前桌面壳有没有这条通道。旧版 Electron（preload 没暴露 download）返回 false */
export function desktopDownloadAvailable(): boolean {
  return api() !== null
}

export interface DesktopDownloadOptions {
  url: string
  fileName: string
  /** 需要鉴权的资源（CI 产物）；公开资源留空 */
  headers?: Record<string, string>
  onProgress?: (p: DesktopProgress) => void
}

/**
 * 交给主进程流式下载。
 *
 * 进度监听的取消必须在 finally 里做：页面切走之后主进程还在 send，
 * 订阅留着就是往一个已经销毁的窗口发消息（Electron 会抛 Object destroyed）。
 */
export async function desktopDownload(
  o: DesktopDownloadOptions,
): Promise<{ path: string; bytes: number; ms: number }> {
  const a = api()
  if (!a) throw new Error('当前桌面壳还不支持应用内下载')

  let off: (() => void) | null = null
  if (o.onProgress) {
    try {
      off = a.onDownloadProgress(o.onProgress)
    } catch {
      // 进度条没有不影响下载本身
    }
  }
  try {
    return await a.download({
      url: o.url,
      fileName: o.fileName,
      ...(o.headers ? { headers: o.headers } : {}),
    })
  } finally {
    try {
      off?.()
    } catch {
      /* 已取消 */
    }
  }
}

/** 取消；主进程按「最终路径」找那次下载，找不到就是已经结束 */
export async function cancelDesktopDownload(path: string): Promise<boolean> {
  const a = api()
  if (!a) return false
  const r = await a.cancelDownload(path)
  return r?.cancelled === true
}
