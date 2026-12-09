import { common, Want } from '@kit.AbilityKit'
import { pasteboard, BusinessError } from '@kit.BasicServicesKit'
import { webview } from '@kit.ArkWeb'

/** 前端传过来的参数，按需取字段 */
interface CallArgs {
  url?: string
  text?: string
}

/**
 * JS 与原生之间的那条桥。
 *
 * 协议只有两条（前端见 `src/lib/harmony.ts`）：
 *
 *   JS → 原生：`__ghxNative.call(id, plugin, method, argsJson)`
 *   原生 → JS：`window.__ghxHarmonyResult(id, ok, payloadJson)`
 *
 * 为什么不用 Capacitor 的协议：那套协议绑定在 androidBridge 上，回调靠
 * callbackId + fromNative 两个约定，没有公开文档；照着重写一遍等于把
 * 一个没人维护的协议复制到新平台。这里只做四件事，一眼能对完。
 *
 * 为什么返回值走 runJavaScript 而不是 return：javaScriptProxy 的调用是同步的，
 * 但 startAbility / setData 都是异步。同步返回只能表示「收到了」，
 * 真实结果必须再推一次。
 */
export class GhxBridge {
  private controller: webview.WebviewController | null = null
  private ctx: common.UIAbilityContext | null = null

  bind(controller: webview.WebviewController, ctx: common.UIAbilityContext): void {
    this.controller = controller
    this.ctx = ctx
  }

  /** 由 JS 调用。方法名与参数顺序必须和 methodList 里声明的一致 */
  call(id: number, plugin: string, method: string, argsJson: string): void {
    let args: CallArgs = {}
    if (argsJson.length > 0) {
      try {
        args = JSON.parse(argsJson) as CallArgs
      } catch (err) {
        // 参数是前端拼的，理论上不会错；真错了也要回一条，不能让 Promise 等到超时
        this.reply(id, false, '参数不是合法的 JSON')
        return
      }
    }

    const key = `${plugin}.${method}`
    if (key === 'browser.open') {
      this.openBrowser(id, args.url ?? '')
      return
    }
    if (key === 'clipboard.write') {
      this.writeClipboard(id, args.text ?? '')
      return
    }
    if (key === 'app.exit') {
      this.exitApp(id)
      return
    }

    // 没实现的方法明确回失败：静默成功会让前端的降级分支永远不触发
    this.reply(id, false, `鸿蒙壳还没实现 ${key}`)
  }

  /** 系统返回键：把决定权交给网页（它处理不了时会调 app.exit） */
  emitBack(): void {
    this.runJs('window.__ghxHarmonyBack && window.__ghxHarmonyBack()')
  }

  private openBrowser(id: number, url: string): void {
    if (!/^https?:\/\//i.test(url)) {
      this.reply(id, false, '只支持 http / https 地址')
      return
    }
    const ctx = this.ctx
    if (ctx === null) {
      this.reply(id, false, '没有拿到 Ability 上下文')
      return
    }
    const want: Want = {
      action: 'ohos.want.action.viewData',
      entities: ['entity.system.browsable'],
      uri: url,
    }
    ctx.startAbility(want)
      .then(() => this.reply(id, true, '{"opened":true}'))
      .catch((err: BusinessError) => this.reply(id, false, err.message))
  }

  private writeClipboard(id: number, text: string): void {
    try {
      const data = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text)
      pasteboard.getSystemPasteboard().setData(data)
        .then(() => this.reply(id, true, '{"ok":true}'))
        .catch((err: BusinessError) => this.reply(id, false, err.message))
    } catch (err) {
      const msg = (err as BusinessError).message
      this.reply(id, false, msg)
    }
  }

  private exitApp(id: number): void {
    const ctx = this.ctx
    if (ctx === null) {
      this.reply(id, false, '没有拿到 Ability 上下文')
      return
    }
    // 先回一条再退：退出之后 JS 上下文已经没了，回不回来都无所谓
    this.reply(id, true, '{"ok":true}')
    ctx.terminateSelf()
  }

  private reply(id: number, ok: boolean, payload: string): void {
    this.runJs(`window.__ghxHarmonyResult && window.__ghxHarmonyResult(${id}, ${ok}, ${JSON.stringify(payload)})`)
  }

  private runJs(script: string): void {
    const c = this.controller
    if (c === null) return
    c.runJavaScript(script).catch((err: BusinessError) => {
      // 页面还没加载完时 runJavaScript 会失败，属于正常时序，不往上抛
      console.warn(`runJavaScript failed: ${err.message}`)
    })
  }
}
