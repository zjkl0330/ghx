/*
 * 预加载脚本：只往页面里放两条能力，不给 fs / child_process。
 *
 * 页面是纯前端，原本靠 `Capacitor.isNativePlatform()` 判断手机壳。桌面版既不是
 * 原生 Android，也不该被当成普通网页（比如「检查 APK 更新」的入口要藏掉），
 * 所以给一个显式标记，避免前端靠 UA 猜。
 *
 * 另一个出口是云盘同步：WebDAV 服务器不放行 CORS，页面里 fetch 必被拦，
 * 交给主进程的 net.fetch 发。只转发请求，不做任何文件读写。
 *
 * sandbox: true 下 preload 只能 require electron，读不了文件，所以版本号用
 * process.versions 提供的运行时版本，应用版本由页面自己的 __APP_VERSION__ 带。
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ghxDesktop', {
  desktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
  /** 云盘同步：{ url, method, headers, body } → { status, text } */
  davRequest: (req) => ipcRenderer.invoke('dav:request', req),
  /**
   * 应用内下载（P2，未验证，页面默认不调用）。
   * 返回 { path, bytes, ms }；进度走 dl:progress，200ms 一帧。
   */
  download: (req) => ipcRenderer.invoke('dl:start', req),
  cancelDownload: (filePath) => ipcRenderer.invoke('dl:cancel', filePath),
  /** 返回取消订阅函数；页面销毁时必须调用，否则主进程会一直往死掉的窗口 send */
  onDownloadProgress: (cb) => {
    const handler = (_e, p) => cb(p)
    ipcRenderer.on('dl:progress', handler)
    return () => ipcRenderer.removeListener('dl:progress', handler)
  },
})
