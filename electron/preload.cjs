/*
 * 预加载脚本：只往页面里放一条「这是桌面壳」的事实。
 *
 * 页面是纯前端，原本靠 `Capacitor.isNativePlatform()` 判断手机壳。桌面版既不是
 * 原生 Android，也不该被当成普通网页（比如「检查 APK 更新」的入口要藏掉），
 * 所以给一个显式标记，避免前端靠 UA 猜。
 *
 * sandbox: true 下 preload 只能 require electron，读不了文件，所以版本号用
 * process.versions 提供的运行时版本，应用版本由页面自己的 __APP_VERSION__ 带。
 */
const { contextBridge } = require('electron')

contextBridge.exposeInMainWorld('ghxDesktop', {
  desktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  chrome: process.versions.chrome,
})
