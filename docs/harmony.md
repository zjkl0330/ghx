# 鸿蒙（HarmonyOS NEXT）适配

> **先说清楚状态**：这份工程能打开、能看懂、资源同步脚本跑通了，但 **ArkTS 部分没有编译过** ——
> 沙箱里没有 HarmonyOS SDK / DevEco Studio，`hvigor` 跑不起来。所以下面凡是涉及「设备上是什么样」的判断，
> 都标成**待验**，没有写成已验证结论。前端那半（`src/lib/shell.ts`、`src/lib/harmony.ts`）有单测，是真跑过的。

## 一、为什么不能直接用 Capacitor

Capacitor 7 的官方平台只有 Android / iOS / Web。它的桥建在两个宿主对象上：

- Android：`window.androidBridge`
- iOS：`window.webkit.messageHandlers.bridge`

鸿蒙的 ArkWeb 两个都没有。社区没有可用的 Capacitor 鸿蒙平台实现，自己照着重写一遍那套
`callbackId + fromNative` 协议，等于把一个没有公开文档、版本间改过的协议复制到新平台，
后面每次 Capacitor 升级都要跟一遍 —— 不划算。

## 二、三条路线

| 路线 | 做法 | 代价 | 结论 |
|---|---|---|---|
| **ArkWeb 套壳** | 一个 Web 组件装 `dist/`，只把 5 个原生能力桥出去 | 少部分能力要各写一遍（剪贴板、外链、退出、返回） | **采用** |
| 重写 ArkTS 原生界面 | 用 ArkUI 把 30 多个页面重画一遍 | 两个前端同时维护，行为必然漂移 | 不做 |
| 等 Capacitor 官方支持 | —— | 没有排期 | 不做 |

套壳能成立的前提是：这个应用本来就是「一张网页 + 几个原生能力」，Android 侧的原生代码只有
状态栏、下载、返回键这几块。鸿蒙上需要补的正好也是这几块。

## 三、做了什么

### 3.1 前端：平台判定收敛到一处

以前「是不是原生壳」有三个写法：`App.tsx` 里到处 `Capacitor.isNativePlatform()`，
`inapp-browser.ts` 自己有一份 `isNativeShell()`，`trends.ts` 里还有一份私有的同名函数。
多一个平台就要改三遍，漏一处就是「某个按钮在鸿蒙上没反应」。

现在统一到 `src/lib/shell.ts`：

```ts
shellKind()      // 'web' | 'android' | 'ios' | 'desktop' | 'harmony'
isNativeShell()  // android / ios / harmony
isHarmony()
```

判定顺序是**鸿蒙 > 桌面 > Capacitor**。鸿蒙必须排第一：ArkWeb 里
`Capacitor.getPlatform()` 会返回 `web`（没有 androidBridge），放后面永远判不出来。

桌面**不算**原生壳 —— 桌面上没有 APK、没有系统下载目录，`apkNative = isNativeShell() && !isHarmony()`
专门给「检查更新 / 下载目录 / 安装包管理」这三处用，鸿蒙上不显示这些入口（它装的是 hap，下了也装不上）。

### 3.2 桥协议

只有两条，双向各一条：

```
JS  → 原生   window.__ghxNative.call(id, plugin, method, argsJson)
原生 → JS    window.__ghxHarmonyResult(id, ok, payloadJson)
系统返回     原生 → window.__ghxHarmonyBack()
```

- `id` 是自增序号，前端用 `Map<id, {resolve, reject, timer}>` 对上号；
- 8 秒没回就 reject（ArkWeb 的 `runJavaScript` 偶尔会丢一次回调，不能让 Promise 永挂）；
- 迟到的结果按 `id` 丢弃，不会串到下一次调用上。

前端实现：`src/lib/harmony.ts`（10 条单测覆盖成功 / 失败 / 超时 / 并发 / 迟到 / 同步抛错 / 返回键）。
ArkTS 实现：`harmony/entry/src/main/ets/bridge/GhxBridge.ets`。

### 3.3 已实现的原生能力

| 插件方法 | 谁在用 | ArkTS 侧做法 |
|---|---|---|
| `browser.open` | `lib/inapp-browser.ts` 打开外链 | `startAbility` + `ohos.want.action.viewData` |
| `clipboard.write` | `lib/clipboard.ts` 复制 | `pasteboard.getSystemPasteboard().setData` |
| `app.exit` | `App.tsx` 首页再按返回 | `terminateSelf` |
| 系统返回 | `App.tsx` 的 `onHarmonyBack` | `Index.ets` 的 `onBackPress` → `__ghxHarmonyBack()` |

剪贴板为什么要走桥：ArkWeb 加载的是 `resource://rawfile`，不是安全上下文，
`navigator.clipboard` 在那里通常是 `undefined` —— 浏览器那两条兜底通道都不通。

### 3.4 没做的（明确列出，不是遗漏）

- **另存为 / 系统下载目录**：`savefile.ts`、`native-download.ts` 在鸿蒙上仍走网页兜底
  （`<a download>`）。ArkWeb 对 `download` 属性的支持要实测，**待验**。
- **沉浸式全屏**：`immersive.ts` 在鸿蒙上直接 return（不报错，只是没有隐藏系统栏）。
- **检查更新**：鸿蒙装的是 hap，没有「下载 APK 覆盖安装」这条路，入口已隐藏。要更新得走应用市场或侧载。

## 四、目录与同步

```
harmony/
├── AppScope/app.json5                 bundleName / 版本号
├── build-profile.json5                compatibleSdkVersion 5.0.0(12)
├── entry/
│   ├── src/main/module.json5          权限只有 INTERNET
│   ├── src/main/ets/
│   │   ├── entryability/EntryAbility.ets
│   │   ├── bridge/GhxBridge.ets
│   │   └── pages/Index.ets            Web 组件 + javaScriptProxy
│   └── src/main/resources/rawfile/www  ← 由脚本生成，不进仓库
```

同步：

```bash
pnpm build
node scripts/sync-harmony.mjs      # 或 pnpm harmony
```

脚本做四件事：整份替换 `rawfile/www`（增量拷贝会留下旧 chunk，白屏时极难查）、
把绝对路径改成相对（vite 的 `base` 是 `'./'`，这步是兜底）、四道校验、写 `build.json`
（版本 / 提交 / 时间 —— 装到设备上之后只能靠它认版本）。

产物约 22.8 MB，其中 22 MB 是内置字体（OPPO Sans，授权要求原样分发，不能子集化）。

## 五、构建与运行（需要 DevEco Studio）

1. DevEco Studio 5.0 以上，`File → Open` 选 `harmony/`；
2. 首次打开会让配置签名（`File → Project Structure → Signing Configs`，勾自动签名）；
3. 先跑 `pnpm build && node scripts/sync-harmony.mjs`，再 `Run 'entry'`；
4. 真机需要开「开发者模式 + USB 调试」。

`compatibleSdkVersion` 写的是 `5.0.0(12)`，对应 HarmonyOS NEXT。要在更老的 API 上跑，
`javaScriptOnDocumentStart` 可能没有（它负责在页面脚本之前注入 `window.__ghxHarmony`），
降级方案是在 `onPageBegin` 里 `runJavaScript` —— 但那会晚于应用脚本一帧，前端会先按网页渲染。

## 六、装到设备上要验的清单

按重要性排，前四条不通过就等于没跑起来：

1. 首屏能出来（不是白屏）—— 白屏通常是 `rawfile/www` 没同步或 index.html 引用了绝对路径；
2. 填令牌后能读到仓库列表（`INTERNET` 权限 + CORS 正常）；
3. **杀掉进程再打开，令牌还在**（`domStorageAccess(true)` 生效，localStorage 没被清）；
4. 点外链跳到系统浏览器，回来还在原页面；
5. 复制仓库地址，粘到别处是完整 URL；
6. 详情弹层打开时按返回：收弹层，不是退出应用；
7. 首页按返回：第一次提示「再按一次返回退出」，第二次真的退出；
8. 中文输入法在搜索框里选词，不会把拼音搜出去（这条与平台无关，但鸿蒙上要确认 ArkWeb 的 `isComposing` 正常）。

## 七、还没解决的

- **ArkTS 未编译**：所有 `.ets` 都是照 API 12 的签名写的，但没有 SDK 验证过。
  第一次在 DevEco 里打开时可能需要微调（常见的是 `@kit.*` 的导入路径与
  `javaScriptProxy` 的 `methodList` 类型）。
- **深色状态栏**：`EntryAbility` 里设了白色状态栏文字，浅色主题下会看不清 ——
  主题切换需要前端把 `dark` 推给原生（可以加一条 `statusbar.theme`），这一版没做。
- **返回手势与侧滑**：鸿蒙的侧滑返回是否走 `onBackPress`，需要在真机上确认（**待验**）。
