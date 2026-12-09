import { common } from '@kit.AbilityKit'
import { webview } from '@kit.ArkWeb'
import { GhxBridge } from '../bridge/GhxBridge'

/**
 * 整个应用就是这一个 Web 组件。
 *
 * 加载的是 `resources/rawfile/www/index.html` —— 由 `scripts/sync-harmony.mjs`
 * 从 `dist/` 同步进来，和 Android 的 `assets/public`、桌面的 `dist/` 是同一份产物。
 *
 * 两个必须打开、否则应用直接不能用：
 *   - `domStorageAccess(true)`：令牌记录、设置、缓存索引都在 localStorage 里，
 *     关掉的话每次启动都是一台新设备，用户得重新填令牌；
 *   - `javaScriptAccess(true)`：React 本身。
 */
@Entry
@Component
struct Index {
  private controller: webview.WebviewController = new webview.WebviewController()
  private bridge: GhxBridge = new GhxBridge()

  aboutToAppear(): void {
    const ctx = getContext(this) as common.UIAbilityContext
    this.bridge.bind(this.controller, ctx)
    // 调试期在 DevEco 的「应用检查器」里能看到 console；发布前可以按需关掉
    webview.WebviewController.setWebDebuggingAccess(true)
  }

  /**
   * 系统返回。
   *
   * 固定返回 true 把事件接住 —— 退到哪一层由页面的返回栈决定（和 Android 的
   * backButton 一致）。页面自己判断「已经在首页」时会调 app.exit 真的退出，
   * 所以这里不能直接 return false：那样在弹层打开时会被系统直接退出应用。
   */
  onBackPress(): boolean {
    this.bridge.emitBack()
    return true
  }

  build() {
    Column() {
      Web({ src: $rawfile('www/index.html'), controller: this.controller })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .fileAccess(true)
        .databaseAccess(true)
        .imageAccess(true)
        .mixedMode(MixedMode.All)
        // 页面脚本执行之前就要有标记：前端靠它判「这是原生壳」，晚了会先按网页渲染一帧
        .javaScriptOnDocumentStart([
          { script: 'window.__ghxHarmony = { native: true };', scriptRules: ['*'] },
        ])
        .javaScriptProxy({
          object: this.bridge,
          name: '__ghxNative',
          methodList: ['call'],
          controller: this.controller,
        })
        .width('100%')
        .height('100%')
    }
    .width('100%')
    .height('100%')
    .backgroundColor('#0d1117')
  }
}
