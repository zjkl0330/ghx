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
})
