import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'dev.zjkl.ghx',
  appName: 'ghx',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0d1117',
    /*
     * 全屏铺满由 MainActivity 自己做（setDecorFitsSystemWindows(false) + 把 insets 写成
     * CSS 变量），所以这里必须把 Capacitor 的自动避让关掉。
     * 设成 auto/force 的话它会直接给 WebView 加四边 margin，内容被整体推离系统栏，
     * 页面再拿一次 insets 就是重复让位，顶部会多出一大块空白。
     */
    adjustMarginsForEdgeToEdge: 'disable',
  },
  server: {
    // 禁止明文 http；不配置 server.url，保证离线可用
    androidScheme: 'https',
  },
  /*
   * 这里**不要**开 `plugins.CapacitorHttp.enabled`。
   *
   * 云盘同步确实需要原生请求（WebDAV 不发 CORS 头），但那个开关不是
   * 「启用插件」，而是让 WebView 把**所有** http(s) 请求都拦下来交给原生 ——
   * 连 GitHub API 的分页（Link 头）、ETag 缓存、ZIP 流式下载一起接管。
   * 那些地方现在靠 fetch 的 Response 语义，被接管后头字段与 body 流都可能变。
   *
   * 插件本身在 Bridge.registerAllPlugins() 里无条件注册，`CapacitorHttp.request()`
   * 直接调用就能走 OkHttp，不需要任何配置。所以只显式调用，不动全局 fetch。
   */
}

export default config
