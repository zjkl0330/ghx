# AGENTS.md — 交接文档

> **项目已于 2026-12-11 停止维护，代码停在 2.0.1（预发布），最后稳定版 2.0.0。** 以下内容保留为历史交接记录，不再继续演进。公告见 [NOTICE.md](./NOTICE.md)。
>
> 给接手的 AI / 未来的自己：**读完这一份就够开工，不用把 `src/` 全读一遍。**
> 真有需要再按下面「目录地图」去精准打开对应文件。
> 用户偏好：中文、结论先行、表格优先、先侦察再动手、不猜、不擅自扩大范围。

## 一句话

安卓与 Windows 上的 GitHub 本地控制台（包名 `dev.zjkl.ghx`）。纯前端直连 `api.github.com`，不依赖任何后端 —— 因为用户经常打不开 github.com，但 API 通常还是通的。同一份 `dist/` 由 Capacitor（安卓）和 Electron（Windows）两个壳消费。

## 30 秒上手

> **改功能之前先看 [`FEATURES.md`](./FEATURES.md)**。它把「现在有哪些功能、每条由谁保证它还在」
> 列成了表，还标出了 10 处没有门禁的死角。删或替换任何东西之前，先在它里面搜一遍 ——
> 很多功能不是被删掉的，是被替换掉的，替代品往往能力更窄。

```bash
cd /workspace/ghx
npx tsc -b                 # 类型检查（noUnusedLocals 开着，未用变量会报错）
npx vitest run             # 单测，必须全绿
python3 scripts/verify-features-doc.py   # FEATURES.md 与代码是否还一致
pnpm build                 # vite 构建到 dist/

# 预览端口必须是 4173：scripts/verify-*.py 里硬编码了这个地址，
# 换成别的端口，所有浏览器验证脚本会连不上、报「connection refused」
npx vite preview --port 4173
```

跑浏览器验证（有头 Chromium，headless 不渲染 backdrop-filter，玻璃会拍成色板）：

```bash
xvfb-run -a python3 scripts/verify-archived.py    # 换你想跑的那个
xvfb-run -a python3 scripts/shots.py              # 重出 README / 官网的门面图（浅色）
```

打 APK（沙箱环境重建过，路径以这一版为准）：

```bash
cd android && ANDROID_HOME=/opt/android-sdk \
  JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64 ./gradlew assembleDebug
# 产物 android/app/build/outputs/apk/debug/app-debug.apk
# 对齐/签名：/opt/android-sdk/build-tools/35.0.0/{zipalign,apksigner}
```

环境缺失时（沙箱重置后常见）按这两步补，别去连 dl.google.com 的主站：

```bash
# 0. JDK 必须是 21：Capacitor 7 的 build.gradle 写死 `sourceCompatibility 21`，
#    sdkman 里那个 20.fx-zulu 编译时会报 "invalid source release: 21"
# 1. Gradle 8.11.1 分发包：wrapper 会跳 github.com 然后挂死
curl -o ~/.gradle/wrapper/dists/gradle-8.11.1-all/*/gradle-8.11.1-all.zip \
  https://mirrors.cloud.tencent.com/gradle/gradle-8.11.1-all.zip
# 2. Android SDK：cmdline-tools + platform 35 + build-tools 35.0.0
curl -o /tmp/cmdline-tools.zip https://mirrors.cloud.tencent.com/AndroidSDK/commandlinetools-linux-11076708_latest.zip
```

`/root/.gradle/init.gradle` 已指向阿里云 Maven 镜像（google / public）。不配的话
配置阶段会卡在 maven.google.com 上九分钟不动 —— 这不是死锁，是在等超时。

> 别用 `java -version` 猜 JAVA_HOME：默认 java 可能是 17 或别的，AGP 8.x 要 21。上面两条路径实测都能用。

签名密钥在 `keystore/`，**指纹必须与历史一致**，否则用户覆盖安装会丢本地数据（保险库、缓存、设置全在 App 私有目录）。

## 技术栈

Capacitor 7 + React 19 + TypeScript + Vite。没有 router、没有 markdown 库、没有状态管理库 —— 全部手写，`src/lib/` 是纯函数层（可单测），`src/ui/` 是组件层，`src/App.tsx` 是唯一的装配点。

## 目录地图

### lib（纯逻辑，必须有测试）

| 文件 | 职责 |
|---|---|
| `api.ts` | GitHub REST 客户端。`request()` 统一入口：GET 走缓存、写后按前缀失效、403 分限流/权限、错误码翻中文 |
| `cache.ts` | 内存 TTL 缓存。`ttlFor()` 按路径分档，`invalidationPrefixes()` 决定写操作清哪些 |
| `vault.ts` | 令牌保险库，AES-256-GCM。设备密钥 + 可选口令 guard；**主密钥（`secrets`）与副密钥（`secrets2`）两个加密区**，`setSecondary` / `secondarySecret` / `allSecrets` / `restore` |
| `backup.ts` | 备份与恢复：文件名带账号与时间、设置白名单（`BACKUP_SETTING_KEYS`）、可选密钥整块 `PBKDF2(210k)+AES-256-GCM` 加密、解析容错、合并/覆盖写回 |
| `reveal.ts` | 主密钥查看密码：PBKDF2-SHA256 存盐与哈希，`hasRevealPass` / `setRevealPass` / `checkRevealPass` / `clearRevealPass` |
| `savefile.ts` | 文件存/取双通道：原生走 `Exporter` 插件（SAF，可选 Google 云端硬盘），网页走 `<a download>` 与 `<input type=file>`。另加 `saveToPublic` —— 二进制另存（`Download/ghx` 或 SAF 面板），下载完成后把成品放到用户看得见的地方；`pickAnyFile` 统一读 base64（文本在 JS 侧还原，二进制原样传），`pickFileBase64` 对应原生 `ACTION_OPEN_DOCUMENT` |
| `tokens.ts` | 令牌体检：`probeToken`、过期分级、风险 scope |
| `repos.ts` | 仓库归一化、筛选（`RepoFilterVisibility` 四档：全部/公开/私有/**归档**）、`countBy`（公开+私有=全部，都不含归档）、批量动作计划 `planBatch` / `runBatchActions` |
| `repo-meta.ts` | 仓库详情的元信息文案：`forkStatusText`（落后 / 领先 / 一致 / 已分叉，回答「要不要同步」而不是报数字）、`forkNeedsSync`（只在真的落后时提醒）、`licenseLabel`（`NOASSERTION` 当没有）、`dateOnly`、`forkOrigin`（parent 优先，只有 source 时标间接来源） |
| `lang-color.ts` | 语言色唯一来源（50 门，按 linguist 官方值）+ `langColor()`。以前在 `RepoList` / `UserPage` / `DashboardPage` / `RepoDetailSheet` 各抄一份且互不一致，同一门语言在不同页面会一个有色一个灰 |
| `lang-share.ts` | `languageShares()`：`{语言: 字节}` → 占比列表。前 `limit` 门单列，其余合并「其它 N 种」；百分比以 0.1% 为单位取整后把差额补给最大项，保证总和 100 |
| `sort.ts` `stars.ts` `topics.ts` | 排序、语言分组、话题解析 |
| `snapshot.ts` | 仓库列表冷启动快照 |
| `storage.ts` | KV 抽象（Capacitor Preferences / localStorage / 内存） |
| `mirrors.ts` | 下载加速站：站点表、测速、URL 拼接、**自定义站点与改地址** |
| `update.ts` | 自更新：版本比较、加速站 URL、打开外部链接、`headReachable` 下载探活 |
| `github-app.ts` | 跳转 GitHub App：`isGithubWebUrl`（只认 https + github.com / gist.github.com + 有路径，挡 `javascript:` 等伪协议）、`repoWebUrl`、`hasGithubApp`（桌面壳恒假）、`openInGithubApp`（原生改 WebView 地址交给 `launchIntent` 转 `ACTION_VIEW`；网页开新标签） |
| `releases.ts` `forks.ts` `workflows.ts` | 发行版/复刻/工作流的状态与校验 |
| `readme.ts` `markdown.ts` `images.ts` | README 解码、自研 Markdown 解析为 Block（含参考式链接展开 `expandLinkRefs`）、图片路径与镜像 |
| `imagebytes.ts` | 私有仓库图片：raw/github 地址反解成 `contents` API 路径（分支名带斜杠时给多段候选）、blob 地址 LRU |
| `timeline.ts` | Issue/PR 动态：把 timeline 事件译成一行人话（标签/指派/关闭原因/改名/引用/合并），`tailLimit` 控制折叠 |
| `translate.ts` | 多通道机翻：Edge / Azure / MyMemory / Google，切段、降级、缓存键，`translateBlocks` 支持 guard 钩子（翻译前改写/还原）；`isNameLike` / `looksLikePinyin` 把拼音与代号型简介挡在翻译之外 |
| `linkguard.ts` | 机翻保行内格式：**不再用 ⟦⟧ 占位符**（v1.1.1 起）。`planInline` 把 spans 拆成可翻片段（纯地址、emoji/符号、已是中文的片段不送翻），`applyInline` 按同顺序把译文填回本地结构 —— 链接 href/顺序/数量全程不经过翻译通道，通道怎么写坏都顶不掉链接。译文缺片段、出现 ◆/�、或原文的 emoji 变少 → 返回 null，调用方保留原块。`inlineGuard()` 供 README 与文档翻译共用。缓存命名空间 `.g4` + 片段哈希 |
| `useDocTranslation.ts` | 一段 Markdown（发行说明等）的整块机翻 hook：guard 保链接/粗体、边翻边显示、失败如实报数、换文档先 cancel 防串台 |
| `search.ts` `trending.ts` `trends.ts` `hotCache.ts` `tabs.ts` `theme.ts` `backnav.ts` `audit.ts` `types.ts` | 搜索语法、热门查询、第三方榜单（GitStock / HelloGitHub 两条来源的解析与缓存）、热门榜单缓存（内存 + 本机快照 + 淘汰）、底栏配置、主题、返回键决策（软键盘视口启发式 `softKeyboardOpen`）、审计、领域类型 |
| `apkstore.ts` | 热门页「APK 商店」入口 + 清单弹层：komi-store 三源合并目录（feed 轮换精选 + most-popular + new-releases，去重 ~174+，静态 JSON 非 GitHub API），多线路候选（用户自填站队首/官方 raw；v1.1.3 起不预置任何代理）、rotation 缓存 6h（缓存键 v2）、`avatarSources` 头像多线路回退（原图 → 自建站头像域名 → url 风格代理改写 → 首字母）、新旧 schema 双认（stargazersCount/stars、owner.avatarUrl/顶层 avatarUrl）、`apkPlatforms` 平台归属、`apkAppToRepo` 复用仓库详情链路 |
| `routes.ts` | **可序列化路由栈**：`Route` 判别联合 + `pushRoute`/`popRoute`/`replaceTop`/`routeKey`/`repoOf`/`routeLabel` |
| `paging.ts` | `Link` 头解析（大小写与空白不敏感，畸形片段跳过）、`nextPage` 无 Link 时按满页兜底 |
| `issues.ts` | Issue 领域：PR 剔除、状态文案、标签配色与计数、筛选；`listIssues`/`getIssue`/`addComment`/`updateIssue`/`setIssueLabels`/`setAssignees`（PATCH 整体替换）/`setLocked`/`listTimeline` |
| `pulls.ts` | PR 领域：mergeable 提示、合并/评审失败码翻译、`parsePatch`/`slicePatch`（400 行上限）、`mergePull`（带 head sha）、`submitReview`、`checkRuns` |
| `code.ts` | 代码浏览：UTF-8 base64 编解码（分块防爆栈）、语言判定、目录排序与摘要、`getFile`/`getMeta`（**目录返回数组、文件返回对象**）、`putFile`/`deleteFile`（`putFile` 支持 `encoding: 'base64'`，二进制上传用）、提交历史与 diff、`writeErrorHint`；新建/上传的纯函数 `joinPath` / `dirOf` / `checkNewPath` / `isBinaryName` / `uploadMessage` / `formatLimit` |
| `refs.ts` | 分支与标签：命名校验、默认分支置顶、含 `/` 的编码处理、新建/删除/改名 |
| `actions-ext.ts` | Actions 补全：日志 zip 解压排序（`fflate`）、`fetchRunLogs`（真机走 `CapacitorHttp`）、产物列表与删除、重跑失败/单作业、`parseDispatchInputs`/`buildDispatchInputs`/`validateInputs` |
| `search-ext.ts` | 六类搜索的查询拼装（code 加引号、issue 强制 `is:issue`）、配额文案 |
| `notifications.ts` | 通知：原因文案、按仓库分组、未读数、`canUseNotifications`（classic-only 判断）、条件请求 |
| `repo-admin.ts` | 仓库设置开关表、改名影响清单、协作员、Watch 订阅、用户资料与关注 |
| `release-ext.ts` | 发行版编辑/发布草稿/删附件（**上传不在这里，见下方 CORS 坑**） |
| `accounts.ts` | 多账号视图：`buildAccounts`（当前置顶）、`nextAccount`（轮换）、`accountLabel`、`switchMessage`、`needsAccountReset` |
| `desc.ts` | 列表简介取数：`pickDescItems`（跳过空简介、按 full_name 去重、只取前 N 条 + 详情保底）、`descText`（译文取值，空串当没翻） |
| `archive.ts` | 源码 zip：`archiveFileName` / `archivePath` / `codeloadViaProxy`、`archiveCandidates`（四条候选按可通性排序）、`pickArchive`（HEAD 探活取第一条通的） |
| `immersive.ts` | 沉浸式全屏的 JS 侧：`setImmersive(on)` 调自写的 `Immersive` 原生插件（Web 端静默跳过） |
| `users.ts` | 用户维度纯逻辑：`visibleUserRepos`（排序 + 只看源仓库）、`forkCount`、`userKindLabel`、`displayName`、`userFacts`（公司/位置/博客/X/加入，空字段不出现）、`normalizeBlogUrl`（补协议）、`joinedText`、`followPath`、`hasMoreFollowers`、`userRepoSummary` |
| `webdav.ts` | 云盘协议：`normalizeDavConfig` / `parseMultistatus` / `davTest` / `davList` / `davUpload` / `davDownload` / `davDelete`，错误码转人话；不碰网络 |
| `dav-send.ts` | 云盘传输层：安卓 CapacitorHttp、桌面 `window.ghxDesktop.davRequest`、浏览器 fetch |
| `dav-config.ts` | 云盘配置落盘：`ghx.dav.v1`（明文，随备份）+ `ghx.dav.pass.v1`（保险库密封，不进备份） |
| `keyboard.ts` | 软键盘让位：`keyboardInset(innerH, vvH, vvTop)`（<120px 视为地址栏伸缩）、`watchKeyboard()` 写 `--vv-ime` 与 `data-vv-ime`，键盘变化后把 `.sheet` 里正在编辑的框滚回可视区 |
| `appearance.ts` | 外观偏好（强调色 / 底栏形态 / 底栏文字 / 背景 / 玻璃 / 动效）：`normalizeAppearance` 逐字段兜底、`applyAppearance` 只写 `<html data-*>`、`ACCENTS` 色板、`accentSwatch` |
| `boot.ts` | 首屏遮罩的撤除：给 `#boot` 打 `data-leaving`，`transitionend` + 420ms 超时双保险，重复调用幂等 |
| `format.ts` | 相对时间、短日期、体积、紧凑数字、路径切分 |
| `about.ts` | 关于页与官网共用的文本：两位作者（含头像文件名与是否给链接）、免责声明五条、功能介绍四组、官网 / 仓库 / 发行版 / 反馈四个地址。组件不写死文案，单测直接对着数据断言；`site/index.html` 与它的同步也在这里盯着 |
| `download.ts` | 下载域：`DownloadTarget`（apk/asset/archive）、`mirrorOfUrl`、`measureRoutes`（**分批并发**）、`rankRoutes`（先分档再比速度）、`SpeedBoard`（按站点存、按自然日有效）、`parseDlParts` / `PARTS_OF` / `PARTS_LABEL`（**6 档分片**，旧值 `multi` 迁移成 `auto`）、`parseDlSaveDir` / `DL_SAVE_LABEL` / `dlSaveDirHint`（**保存位置三档**）、`bgDownloadView`（后台下载横幅文案，纯函数可测） |
| `native-download.ts` | 原生下载桥：`status` / `exists` / `takePending` / `notifyState` / `openNotifySettings` / `discardResume`，`status` 带 `resumeBytes` / `resumable` / `resumed`，字段与 `DownloadPlugin.java` 逐项对齐；另存的 `saveToPublic` / `mimeOfName` 从 `savefile.ts` 转出（Exporter 插件只在那里注册一次） |
| `dl-history.ts` | 下载记录：`pushRecord` / `parseHistory` / `removeRecord`，上限 60、去重键 `repo\|kind\|name`、取消不留记录 |
| `graphql.ts` | 批量查发行版资产（一页仓库一次请求）；`NOT_FOUND` 缓存空、`FORBIDDEN`/`RATE_LIMITED` 不缓存 |
| `rel-badge.ts` | 仓库行 APK / EXE 标记的判定与缓存键 |
| `font.ts` | 界面字体偏好：`readFontPref` / `writeFontPref` / `applyFont`（只写 `<html data-font>`） |
| `update-pref.ts` | 更新提示开关：只有明确存了 `off` 才关，读不到按开 |

> 原生层（`android/app/src/main/java/dev/zjkl/ghx/`）：`MainActivity` · `InsetsBridge` · `ImmersivePlugin` · `DownloadPlugin` · `DownloadHub`（进程级单例，活的下载线程在这里） · `ChunkedFetch` / `ChunkPlan`（最高 32 路分片 + 断点续传，**不依赖 android.\***，能在普通 JVM 上真跑） · `ResumeState`（每片进度账本，纯 Java） · `NotifText`（通知文案格式化，同样纯 Java） · `DownloadService`（前台服务） · `DownloadActionReceiver`（通知上的取消按钮） · `ApkInstaller`（安装入口，页面与通知共用）。

> 原生逻辑怎么测：`scripts/test-chunked.sh` 会 `javac` 编译 `ChunkPlan` / `ChunkedFetch` / `NotifText` + 三个测试类，在**普通 JVM** 上起本地 HTTP 服务造 206 / 200 / 302 / 限速 / 偶发 503 五种线路，跑 33 + 39 = 72 条断言。CI 里挂在构建 APK 之前，原生逻辑坏了不用等十分钟才红。**沙箱没有模拟器、没有 /dev/kvm，别指望跑 Instrumented Test。**

### ui（组件）

`RepoList` 主列表 · `RepoDetailSheet` 仓库详情动作 · `ReadmeSheet` 自述阅读+机翻 · `StarsPage` 星标 · `HotPage` 热门/搜索 · `PipelinesPage` 流水线二级页 · `WorkflowSheet`/`RunSheet` 工作流与运行 · `LogSheet` **日志与产物** · `ReleasesSheet` **发行版列表 + 说明渲染与机翻** · `ForksSheet` · `StargazersSheet` **star 名单（头像多源回退、最多 3 页）** · `VisibilitySheet` 批量可见度 · `CreateRepoSheet` · `SortSheet` · `MirrorSheet` **加速站管理** · `ProfilePage` 个人页 · `SettingsPage` 设置 · `AboutPage` **关于（作者 / 功能 / 免责 / 官网）** · `TokenVault` 令牌库 · `AuditLog` · `GuardSheet`/`UnlockScreen`/`LockedScreen` 口令三件套 · `UpdateSheet` · `RepoPickerSheet` · `useDescTranslation` 简介批量机翻 hook · `icons.tsx`

第二批（v0.5.3）：`RepoPage` 仓库主页（自述/发行版/分支/流水线/复刻/设置 chips + 代码/Issues/PR/动作页签）· `IssuesPage`/`IssuePage` · `PullsPage`（含 `PullPage`）/`DiffView` · `CodePage`（含 `FileEditor`）· `CommitsPage`（含 `CommitPage`）· `RefsPage` · `NotificationsPage` · `SearchPage` · `UserPage` · `RepoAdminPage` · `ComposeSheet` 新建 Issue/PR · `MarkdownView` 通用渲染（表格/任务列表）· `PageHeader`+`PageState` 统一顶栏与状态 · `useLoad` 统一加载 hook

第三批（v0.5.4）：`AccountSheet` 账号切换面板 + 多设备响应式（内容居中、safe-area、横屏矮屏）

第四批（v0.5.5）：磨砂玻璃底栏（悬浮胶囊 + 厚底色 + 砂面噪点 + 实心选中态图标）· 热门/星标接入简介机翻 · 应用图标与启动图重绘（`assets/icon/*.svg` + `scripts/make-icons.py`）· `scripts/shots.py` 用 mock API 出 README 截图（含主页自述与看板，图片也在本地造） · `scripts/probe-webkit.py` 比对 Chromium / WebKit 渲染

第六批（v0.6.4）：`SettingsPage` 的外观面板（色板 / 六组分段控件）· 首屏遮罩改为 `index.html` 内联，不经 React

第五批（v0.6.3）：`UserListSheet` 关注者 / 正在关注列表（30 一页，点人继续跳）· `UserPage` 重写（头像 / 资料事实行 / 三个统计 / 仓库排序与 fork 过滤 / 加载更多）

### 样式

`src/styles/theme.css` 单文件，**只用 CSS 变量**（`--bg` `--surface` `--text` `--text-dim` `--line` `--blue` `--blue-soft` `--green*` `--red*`，以及底栏专用的 `--glass-*` 与 `--tab-active-*`）。深色/浅色靠 `<html data-theme>` 切换，新组件禁止写死颜色。

> 图标的坑：① GitHub mark 是「实心圆盘 − 猫」的复合路径，直接填色得到的是「深圆盘 + 白猫」；想要「黑猫剪影」必须反相负空间（遮罩里铺黑、画白圆、再用 path 挖掉 F，剩下圆盘 − F = 猫），但反相后猫底会被原图的圆裁成平口，小尺寸下退化成黑块，所以最终选的是标准反色（深圆盘 + 白猫）。② SVG 渐变默认 `objectBoundingBox`，遇到细长/零面积包围盒会退化成纯色（细线直接消失），一律写 `gradientUnits="userSpaceOnUse"`。③ 图标改白底后，`splash_background` 必须一起改白，否则深色圆盘压在深色启动屏上不可见；而它同时被 `windowBackground` / 系统栏色引用，直接改白会让横屏白边复活 —— 拆出独立的 `window_background` 才是正解。

> 玻璃底栏的坑：① 选中态药丸是 `position: absolute` 的伪元素，**必须 `z-index: -1`**，否则它会盖住图标与文字；② 底栏 `position: fixed` 后，`.app.with-tabs > .page` 的 `padding-bottom` 是唯一让最后一行不被压住的东西；③ `backdrop-filter` 是可靠的 —— 之前判断「完全不执行」是被截图环境骗了：Playwright 默认的 headless shell 不做 blur，`blur(0px)` 与 `blur(100px)` 才会一模一样。换成有头 Chromium（`xvfb-run` + `--use-angle=swiftshader`）后 `blur(64px)` 能把正文彻底抹平。所以底栏必须有真模糊，老 WebView 由 `@supports not` 兜到 0.96；**`scripts/shots.py` 必须跑有头浏览器**，否则 README 里拍出来是块没有模糊的色板；④ 居中别用 `left:50% + translateX(-50%)`，`transform` 会让 backdrop 采样进一步失准；⑤ 横屏白边有两个来源，一个是内容列被 `--content-max` 卡住（现在只要 `orientation: landscape` 就铺满，别再加高度条件），另一个是 `AppTheme.NoActionBar` 在 DayNight 浅色模式下 `windowBackground` 是白的，横屏时系统导航栏那一条会露白 —— 必须在主题里显式给深色 windowBackground + navigationBarColor。

> **玻璃为什么看起来像实心板（v0.6.2 量出来的，别再靠调 alpha 试）**：① 旧 tint `rgba(22,27,34,.42)` 叠在 `#0D1117` 上是 `rgb(17,21,28)`，对比度 **1.03:1**；浅色白 tint 叠白底更彻底，**1.00:1** —— 填充色和页面底色其实是一个颜色，看得见它全靠边框 + 顶边高光 + 大投影，而那三样都是「实体卡片」的线索。② `blur(<length>)` 的参数是高斯核**标准差**，`blur(34px)` 的 3σ≈102px，胶囊只有 58px 高，一半以上采样能量来自元素外，背后内容被平均成色斑 —— 透不出形状，眼睛就判定成不透明。③ `brightness(1.02)` 对 `(13,17,23)` 取整后完全不变，是空操作；浅色下还会被 clip。④ 解法不是降 alpha（降到 0.1 只是「没有板」），而是：tint 0.26 + `blur(12px)` + `saturate(185%)` + 1px `conic-gradient` 镜面环，可读性交给玻璃**背后**的 `.glass-backdrop` 压暗层 —— 这正是 HIG 对 clear 变体的建议：不透明度加在玻璃背后，不是加在玻璃上。⑤ `isolation: isolate` **不在** backdrop root 的触发条件里（Filter Effects 2 只列 filter / opacity<1 / mask / clip-path / backdrop-filter / mix-blend-mode / 对应 will-change），别再把它写成「会切断模糊」；`.tabbar button.on::before` 里的 `backdrop-filter` 才是真空操作 —— 父级已建 backdrop root，子元素采样到的是父级填充。⑥ 老 WebView 降级分支要同时补回实色 `border-color`，否则 transparent 边框会露出窗口底色。
> **镜面环不能和底色挤在一组 `background` 里（v0.6.5 的根因）**：`linear-gradient(玻璃色) padding-box, conic(环) border-box` 这招只在不透明底色下成立。玻璃是半透明的，padding-box 那层压不住 border-box 的 conic —— 环在 0deg/360deg 是纯白，整块底栏被垫成白板，**alpha 调到 0.18 也一样白**，所以「浅色怎么调都不透」根本不是色值问题。现在环由 `.tabbar::after` 画：`padding: 1px` + `mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0)` + `mask-composite: exclude`，只留 1px 边。另：浅色用 0.20 底色 + `blur(6px)`，`blur` 是标准差，σ=12px 时 3σ=36px 已超过胶囊高度，一行 14px 正文会被平均成纯色 —— 想「看见背后」就必须把 σ 压到 6px 附近，不能只降 alpha。

> **全屏（edge-to-edge）的坑**：① 别把 Capacitor 的 `adjustMarginsForEdgeToEdge` 设成 `auto`/`force` —— 它会直接给 WebView 加四边 margin 并 `CONSUMED`，全屏立刻失效；保持 `disable`，由 `MainActivity` 自己 `setDecorFitsSystemWindows(false)`。② `env(safe-area-inset-*)` 在 Android WebView 多数机型恒为 0，必须把 `WindowInsetsCompat` 量出来的值注入成 `--inset-*`，CSS 里用 `max(env(...), var(--inset-*))` 取大值（不能相加，否则重复让位）。③ `setDecorFitsSystemWindows(false)` 之后 `adjustResize` 不再缩窗口，输入法只报 `ime` insets —— `.app` 要 `padding-bottom: var(--kb)`，底栏与压暗层同时淡出，否则键盘会盖住输入框。**底部弹层是 `position: fixed`，不吃 `.app` 的 padding**：`.sheet` 的 `bottom` 与 `max-height` 必须自己读 `--kb`（= `max(--inset-ime, --vv-ime)`），v1.3.4 之前密钥密码框被键盘整块盖住就是这么来的。④ `StatusBar.setOverlaysWebView()` 只动状态栏、用的全是 API 30 就废弃的 `setSystemUiVisibility`，铺不到导航栏；`StatusBar.hide()` 也不设 `systemBarsBehavior`。要沉浸式全屏就用自写的 `ImmersivePlugin`（`WindowInsetsControllerCompat.hide(systemBars)` + `BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE`）。⑤ 自定义插件必须在 `super.onCreate()` **之前** `registerPlugin()`，Bridge 在 `super` 里就建好了。⑥ **`overflow-y: auto` 会把 `overflow-x` 一起变成 `auto`**：只想竖向滚动的容器必须显式写 `overflow-x: hidden`，否则里面任何元素越界 1px（`width: 100%` + 左右 margin 是最常见的一种）都会让整块区域能左右拖。v1.3.5 之前热门榜能横拖 32px 就是这个。

> **启动屏的三个坑（v0.6.4）**：① `android:background` 是 View 属性，写在主题里对窗口无效 —— 启动背景必须用 `android:windowBackground`，否则 Android 11 及以下显示的是 DayNight 默认底色，开屏先白/黑闪一下。② `windowSplashScreenAnimatedIcon` 不要复用 `@mipmap/ic_launcher_foreground`：自适应图标前景层是 108dp 画布里只占 66dp，系统又按 192dp 的圆裁一次，图标会小到看不清。用专用矢量，且形状必须是正圆（无 `iconBackgroundColor` 时系统强制圆裁，方形图标的四角会被切）。③ WebView 内的启动遮罩尺寸要对齐系统 splash：Android 12 的内容圆是 192dp，遮罩里的图标直径按 192 铺（本项目的 SVG viewBox 就是 192，铺 184px），差一倍时切换会明显「缩一下」。

> **用户主页的两个坑（v0.6.3）**：① `.avatar` 是固定尺寸容器（30 / 58px），往里塞 `<img>` 必须给 `width:100%; height:100%`，容器还要 `overflow:hidden` —— 少了这一步，460px 原图按自身尺寸绘制，整页被横向撑爆：统计卡飘到头像上、仓库列表被推出屏幕，表现上就是「个人主页打不开」。更稳的是照其它页面把 `.avatar` 直接写在 `<img>` 上。② `theme.css` 里 `.badge` 有两处定义，后一处是通知未读角标的红底方块，它会把仓库行的 Public / 私有 / 已归档标签一起染成红块。计数角标现在叫 `.badge.count`，新加标签类别再撞 `.badge`。

> **动效的三条纪律（v1.3.9，theme.css 末尾那一节）**：① 只动 `opacity` / `transform`，不碰宽高与间距 —— 动画期间布局不变，`verify-motion.py` 拿「开动效 / 关动效」两种上下文的行坐标逐个比对，必须完全相等。② 一律 `backwards` 收尾，**不用** `both` / `forwards`：结束后元素要回到 `transform: none`，留一个非 none 的 transform 会让它变成 containing block，弹层里任何 `position: fixed` 的后代坐标都会跟着跑偏，而且肉眼几乎看不出来。③ 时长 0.3s 以内、依次入场总时长 0.36s 以内 —— 各 `verify-*.py` 在 500ms 后截图，到那时必须已经是终态。另：`html[data-motion='calm']` 那条全局规则**必须同时压 `animation-delay`**，只压时长的话，依次入场的 delay 还在，会看到「逐项闪现」；`prefers-reduced-motion: reduce` 时整段 `animation: none`，弹层直接出现。弹层入场**不要做透明度淡入**：0.24s 的半透明窗口里，背景列表的字会从头像与标题之间透上来，比不动更脏（遮罩负责变暗，弹层负责升起）。

> **小窗的三条纪律（v1.4.0，theme.css 末尾「矮窗口」那一节）**：① 响应式别只写 `(orientation: landscape)` —— 竖屏小窗（360×400）宽小于高，横屏规则一条都不命中，固定头部会吃掉窗口的三分之一。要用 `max-height` 兜住「高度不够」这个真实约束，现阈值 520px（覆盖 320×360 / 360×400 / 411×450 / 640×360 / 800×420，不碰 ≥640 的竖屏与平板）。② 弹层头部要 `position: sticky`，**并且 `.sheet` 的 `padding-top` 必须归零** —— sticky 贴的是滚动容器 padding box 的顶边，留 10px 内边距就会在头部上方留一条缝，滚动的行从缝里透出来（v1.4.0 第一版就这样，截图里能看到「发行版」剩下半行）。顶部留白改由 `.sheet-head` 自己的 `padding-top` 承担，再给 `::after` 铺 16px 同色渐隐，把下沿的硬切糊掉。③ 小窗里 `96vh` 仍然保留「顶部露一条遮罩」，别做 100vh —— 遮罩是「点一下就能关」的退路，全屏之后只剩右上角那个叉。④ **矮 ≠ 手表**：320×360 既是「安卓自由窗口的最小尺寸」，也落在 `looksLikeWatch` 的尺寸区间里（0.89 的宽高比），光看数值分不开。判据取「宽 ≥ 300 且高 > 宽 + 8 → 不是手表」，并且 `theme.css` 里矮窗口那一段的 `:root` 要带 `:not([data-form^='watch'])`、整段排在手表段**之后** —— 两段都命中时「更窄的那件事」赢。（v1.9.6 踩过：小窗被套上 34px 的手表底栏，弹层变全屏。）⑤ 量「固定头部有多高」要用**第一行列表的上边界**，别用 `.page` 的 `getBoundingClientRect().top` —— `.page` 是滚动容器，那个值就是滚动位置，一滚就变负、滚到底卡在 0。

> **看板下钻的三条纪律（v1.4.1）**：① 日历格子是按钮，不是色块 —— 手机没有 hover，只挂 `<title>` 等于「哪天的数据都看不了」。格子和明细必须同一个口径算（`contributionGrid` 与 `dayBreakdown` 各写一套，迟早「格子写 5、点开写 4」），单测里有一条直接拿两边对数。② 方向键的起点用「当前选中日」，**不是**「焦点所在格」：焦点搬迁在 `useEffect` 里异步做，用焦点格算起点会出现「连按 ←← 只退一天」。③ 选中描边用 `var(--text)`，别用强调色 —— 最深那档格子（level 4）本身就是强调色，同色描边等于没画。另：Star 排行默认只露 5 条时必须给「全部 N 个」入口，别让第 6 个仓库没有门。

> **语言占比的三条纪律（v1.4.3）**：① **百分比加起来必须等于 100** —— 各段 `width` 是百分比，加起来 99.9% 时轨道右侧会露出一条灰底，看起来像少了一段；用「0.1% 为单位取整 + 差额补给最大项」，不要为了好看硬塞四舍五入。② **未知语言用灰，不要哈希出颜色** —— 灰表示「不在表里」，随机色会让人以为那是某一门具体语言，而且同一门语言换台设备就变个色。③ **这段是补充信息，失败就不显示** —— 不弹 toast、不写错误行、不占位；详情页主信息（star / fork / 语言 / 推送时间）已经在四宫格里，彩条只是补一个比例。

> **仓库详情的三条纪律（v1.4.2）**：① 列表接口里的 `parent` / `source` 是完整仓库对象，`normalizeRepo` 要递归拍平 owner，否则「Fork 自」会渲染成 `[object Object]/ghx`；但只留全名 / star 数 / 默认分支，整个对象塞进列表缓存会让每个 fork 多背几百个字段（真要打开上游时按名字重拉一份，快照里的 star 数本来就旧）。② 上游对比失败**不能隐藏那一行** —— 上游被删 / 转私有 / 改过默认分支都会 404，但「Fork 自 xxx」仍然成立，降级成「无法与上游比较」即可，琥珀色的「落后」提示要跟着去掉。③ 需要额外请求才有内容的入口（star 名单、上游最新版）必须写降级文案：401 说「要令牌」、404 说「没发过版」，别一律当成「没有」——用户分不清「没人 star」和「没权限看」。

> 焦点框不许留浏览器默认值：`.row` 被返回键把焦点落回时会画 2px 纯黑 outline，浅色下像给整行套黑边、深色下几乎看不见。统一 `:focus-visible { outline: 2px solid var(--blue); outline-offset: -2px }`。

> 下 zip 的坑：`/archive/refs/heads/<branch>.zip` 只是个 302，真字节在 `codeload.github.com`；自建站是透明路径代理，把 302 交出去就断了，只有 url 型反代能整段代理。公共反代里能吃 codeload 的很少（多数 403/404），所以候选顺序是「当前镜像 codeload → 用户填的反代 → 当前镜像 archive → 官方」，并且必须 HEAD 探活（Capacitor 原生 HTTP 支持 HEAD，`HttpRequestHandler` 只在非 GET/HEAD 时才挂 body）。Web 端别探活，CORS 会把 HEAD 全判死。

## 七个核心机制（改之前必须懂）

### 1. 返回键（`backnav.ts`）

优先级：键盘 → 口令面板 → 页内弹层（`localBacks`）→ App 弹层（`sheet`）→ 二级页面栈 `routeStack` → 多选 → 非首页 Tab → 首页两次确认退出。
`resolveBack` 返回动作对象（`pop-screen` / `sheet` / `exit`…），`App.applyBack` 执行。
**新增页面必须同步改 `backnav.ts` + 补测试**，不能只在 UI 里加 `onBack`。

两层「弹层」要分清：

- **App 弹层**（`sheet` 状态）：详情、发行版、下载、密钥、备份… 由 `App` 渲染，进 `backnav` 的 `SheetName`。
- **页内弹层**：长在某个页面里的层（星标文件夹、Issue 筛选、关注列表、文件操作面板、详情里的编辑表单、密钥闸门、恢复摘要）。
  子组件用 `registerBack(fn)` 注册、返回的注销函数在 effect 清理时调用；`applyBack` 从**最后注册的开始问**（LIFO）。
  不注册的话，按返回会把整页带走 —— 编辑到一半的字直接没了。

弹层的来源参数（`BackState` 里的五个 return）：

| 字段 | 谁用 | 语义 |
|---|---|---|
| `hasWorkflow` | run | 运行详情从工作流进来 → 回 workflow |
| `mirrorReturn` | mirrors | 从更新弹层/设置进来 |
| `subReturn` | releases / forks / readme | 从详情弹层(`detail`) 或仓库主页(`none`) 进来 |
| `multiReturn` | multi | 从详情或复刻面板进来 |
| `downloadReturn` | download | 从更新/发行版/详情/日志进来 |
| `detailReturn` | detail | 从列表(`none`)/商店(`apkstore`)/复刻(`forks`) 进来 |

**`detail` 是栈不是单值**：商店 → 详情 A → 复刻 → 详情 B 能同时存在两层，`detailStack` 每项记 `{repo, back}`；
退一层弹一层，`to === 'none'` 才清整摞。单值会让 B 覆盖 A 的来源，两层互相指、来回鬼打墙。
复刻面板另存 `forksRepo`，否则从复刻钻进详情后，退回面板会变成列「复刻的复刻」。

**弹层里跳整页（v1.3.8）**：详情弹层的「仓库主页」「工作流」以及简介里的链接都会
`closeSheetTo('none')` 再 `pushTo`。如果详情是从商店 / 复刻面板钻进来的，光这样等于连退三层 ——
`App.leaveDetailFor` 把「下面那层弹层」记进 `sheetReturnRef`，`popTo` 退回到同一深度时
`setSheet` 放回去。从仓库列表进的详情**不**记（`detailReturn === 'none'`）：退回来就该是列表，
把已在导航时收掉的弹层再弹出来只会让人以为没退。任何新的 `pushTo` 都会让这条记录作废。

### 退回不重来：`useKeptState` / `useKeptScroll`

弹层是条件渲染的，关掉就卸载，`useState` 全没。但用户的预期是「回到刚才那页」，
不是「重新进来一次」。所以面板里的**浏览态**（搜索词、平台筛选、上次列表、滚动位置）
走 `src/ui/useKept.ts`，底层是 `src/lib/sheetstate.ts`：模块级 Map，只在本次会话有效，
刷新页面就清空 —— 它不是配置，不该进 Preferences。

```tsx
const [q, setQ] = useKeptState('shop:q', '')          // 和 useState 同签名
const scrollRef = useKeptScroll<HTMLDivElement>('shop:scroll')
<div className="sheet" ref={scrollRef}>
```

- key 要能区分对象：复刻列表、Issue 筛选都带 `owner/repo`，否则换仓库会看到上一个的残留。
- **别拿它存业务数据**（令牌、仓库列表这种有自己缓存层的），只存「翻到哪」。
- 滚动恢复会逐帧追 12 次（内容异步铺开时高度不够，浏览器会把 `scrollTop` 夹到 0），
  手指一碰（pointerdown / wheel / touchstart）立刻停手，不跟正在滑的人抢。
- **卸载时记账要判 `el.isConnected`**：React 拆弹层时先改 DOM 再跑被动 effect 清理，
  这时读到的 `scrollTop` 是 0，无条件写回会把位置抹平 —— 退回来永远在顶部。

**页签页与路由页也会被卸载**（这是 v1.3.8 修「点进仓库退回来变主页」的根因）：
`App` 用 `!route && tab === 'x'` 渲染页签，路由一压上来整页就从 DOM 摘掉，
组件里的 `useState` 全部归零。所以「浏览现场」要放 `useKeptState`：

| 页面 | 键 | 留什么 |
|---|---|---|
| `HotPage` | `hotview:{tokenId}` | 搜索词、排序（`range` / `lang` 本来就走 `hotPref`） |
| `StarsPage` | `starsview:{accountId}` | 搜索词、看法、语言、文件夹 |
| `SearchPage` | `searchview:{scope}` | 类别、搜索词、结果、总数（结果也留：搜索配额 10 次/分钟） |

三条纪律：① 键要带账号（`tokenId` / `accountId`）或范围（`scope`），否则切号会串；
② **切页签要清**（`App.go()` 里 `forgetPrefix`）—— 切页签是「重新开始」，只有被路由顶掉才算「同一次浏览」；
③ 锁屏 `forgetAll()`，搜索结果里可能有私有仓库名。

### 热门翻页与搜索记录

热门页签是条件渲染的（`tab === 'hot' && <HotPage/>`），切页签就卸载，
所以「翻到第几页」不能只放组件 state。

- **榜单快照只存第一页 30 条**（`hotCache` 的 L0/L1），追加页存 `moreMemory`（`peekHotMore` / `putHotMore`），
  只放内存、不落盘 —— 它属于「这一轮翻到哪」的浏览现场，不是榜单本体。
- **手动刷新（`fresh`）要先 `dropHotMore`**，否则旧榜单的第 2 页会挂到新榜后面。
- **`applyCached`（切时间段/语言）必须同步换 `page` / `hasMore`**：缓存里只有第一页，
  不换的话从「已翻到底」的组合切过来会永久失去「加载更多」。
- **跨页不整体重排**：每页内部按日均涨星排，追加时不再全表排序。
  已看过的位置每点一次跳一次，比跨页略不单调更难受。
- **搜索的翻页有硬上限**：GitHub 只放行前 1000 条（`page × per_page ≤ 1000`），
  到顶就 `hasMore=false`，别去撞 422。
- **搜索记录只记有效的那一下**：回车、或从结果里点开仓库。边打边搜会把
  `l` / `lo` / `loc` 全记一遍。按 `tokenId` 分开存（`src/lib/searchlog.ts`），多账号不共享。

### 第三方榜单：能力不一样就别共用一套控件

热门页顶上的「来源」有三档：GitHub（原有，`search` 近似 + 语言筛选 + 无限翻页）、
Trending（GitStock 存的 `github.com/trending` 快照，带当日涨星）、精选（HelloGitHub 中文人工推荐）。
后两份在 `src/lib/trends.ts`，**能力不同**，界面必须按来源关掉不支持的控件，否则就是一堆假按钮：

| 来源 | 时间档 | 语言筛选 | 星数 | 翻页 | 数据形态 |
|---|---|---|---|---|---|
| GitHub | 有 | 有 | 有 | 有（1000 条上限） | `search` 现算，按日均涨星重排 |
| Trending | 有 | **无**（上游只有全语言榜） | 有 | 无（一次 14–18 条） | 逐小时快照，带 `stars_gained` |
| 精选 | **无**（月刊） | 无 | **无** | 有（20 条/页） | 编辑推荐，中文标题与简介 |

- **星数未知就写 null，不要写 0**：HelloGitHub 不给 star，`Repo.stargazers_count` 只能是 0 占位，
  界面靠 `TrendItem.stars === null` 把「★ 0」藏掉 —— 榜单里出现一排 0 星是硬伤。
- **不要拿第三方条目去机翻**：原站榜用 `description_lang=zh` 要的中文译文，精选本来就是中文，
  再过一遍机翻只会把中文译成怪话，还白烧配额（`descItems` 对第三方来源恒为空）。
- **署名要摆出来、点得开**：`数据来自 GitStock（gitstock.org）· 非 GitHub 官方榜单`。
  这两份都不是官方数据，用户有权知道自己在看谁排的榜。
- **网页端读不到精选**：`api.hellogithub.com` 只对 `hellogithub.com` 自己回 `ACAO`，WebView 里
  fetch 必被拦；原生端走 `CapacitorHttp` 才行。所以 `TrendNetError` 要分「断网」和「跨域」两种说法，
  对精选说「用 App 打开」，别让用户一路换网络重试。
- **缓存按 (来源, 周期) 分、不按账号分**：两份都是公开数据，换号看到的一模一样；
  新鲜度跟上游走（原站榜 30 分钟、精选 12 小时），过期先贴旧的再静默刷新。
- 「来源偏好」存在 `HotPref.source` 里（老偏好没有这个字段，读出来按 GitHub 处理）。

### 机翻覆盖：新增列表页必须接 `useDescTranslation`

三步：`pickDescItems(list, limit)` 挑要翻的 → `useDescTranslation(items, descOpts)` 拿译文表 →
`descText(map, full_name)` 取单条并决定是否显示「译」标。`descOpts` 由 App 统一构造
（开关 / 通道 / 目标语言 / Azure key / 缓存 store），页面只负责传下去。

| 页面 | 上限 | 备注 |
|---|---|---|
| 仓库列表 | 30 | `descZh` 直接透传 |
| 星标 | 30 | 列表 / 按语言两种看法共用一份 |
| 热门 | 60 | 跨页追加，翻到哪翻到哪 |
| 个人页 | 60 | v1.3.2 补上，此前只有英文原文 |
| 仓库主页 | 1 | `pickDescItems([], 1, meta)` 用 extra 槽 |

漏接不会报错、不会崩，就是安静地显示英文 —— 所以「新加一个列表」要主动过一遍这张表。

### 恢复现场：配置页不算「上次看到哪儿」

`profile` / `settings` / `tokens` / `audit` 是配置入口，不是内容。把它们也恢复，
用户切回账号第一眼就是「我的」页，仓库列表反而要再退一层（v1.3.0 的实际反馈）。

- `restorableStack()`（`lib/routes.ts`）以第一个配置页为截断点，连同压在它上面的子页一起丢掉；
  裁完为空就回主界面（仓库列表）。内容是照常恢复的：repo / code / issue / pull / notifications。
- **四个入口都要过**：`saveWorkspace`（内存表）、`encodeWorkspace`（落盘）、
  `decodeWorkspace`（读盘，兜住旧存档）、`App.activate`（切号恢复）。只改一处会从别的路径漏回来。
- 回归：`scripts/verify-restore.py`（8 条）。改这块要顺带做反向验证 ——
  把 `restorableStack` 改回恒等，脚本必须在「切回主账号」一项挂掉。

### 底栏选中块：画的是场，不是位移

`src/ui/TabMetaball.tsx` + `.tab-goo`（theme.css）。选中底色已经不在
`button.on::before` 上——那里只剩 1px 描边和顶光，底色归 SVG。

流程：`feGaussianBlur(σ=6)` 把形状散成 alpha 亮度场 → `feColorMatrix` 只放大
alpha（`a*22-8`）→ 阈值 0.386 以上的像素留下。**融合是阈值线在场上重划**，
不是两个形状贴一起，所以调"融合感"等于调 σ 与那个矩阵，不是调圆角。

四条硬约束，改之前先读：

| 约束 | 原因 |
|---|---|
| 填充必须**实色**，透明度放在容器 `opacity` | 阈值判的是 alpha；0.42 的半透明填充在 `a*22-8` 里算出来是负数，整块被抹掉 |
| 容器从 `svg.parentElement` 取，不要让父级传 ref | 子组件 `useLayoutEffect` 早于父元素 commit ref，首帧拿到的是 null，静默跳过 → 「刚打开时块根本没画出来」 |
| ResizeObserver 要**比对尺寸** | `observe()` 首回调无条件来一发，直接 `land()` 会把刚启动的动画抹平 |
| σ=6 时两球心距 >16px 就断开 | 一格 118px，「跨格相融」几何上不成立；硬加终点球/起点残滴只会得到孤立的圆和挂着的残影 |

新增 tab、改底栏内边距、加 dock 变体都不用动 JS：位置全来自 `offsetLeft/Width`
的真实布局。但要保证 `.tabbar` 仍是 `TabMetaball` 的直接父级。

### 底栏拖动：三条边界与一个不生效的滤镜

v1.9.6 照 KernelSU 的浮动底栏补了「按住滑块横拖」。实现分两条路：

- **拖动中**用 `.tab-dragpill`（一块 div），`pointermove` 里直接写
  `style.transform` —— 每帧 setState 会把整个 App 重渲染（几百行列表），必卡；
- **松手**把落点 `originX` 交给 `TabMetaball`，它从手指位置接着做吸附动画，
  形状始终是同一块，看不出交接。

四条踩过的坑：

| 坑 | 现象 | 正确做法 |
|---|---|---|
| `nav.setPointerCapture()` | 三个页签全都点不动 —— 捕获把随后的 **click 也重定向到 nav**，按钮收不到 | 不捕获，在 window 上挂一次性的 `pointermove` / `pointerup` |
| 滑动范围写成 `[0, (n-1)*tw]` | 拖到最后一格差 4px（正好是 padding） | 范围是 `[第一格 offsetLeft, + (n-1)*tw]` |
| 给 `.tabbar` 常驻 `transform` | 玻璃采样失准、正文从底栏里透出来（v1.x 的老坑） | 只在 `[data-drag='1']` 时挂，松手立刻摘掉 |
| 胶囊占满可用宽度 | 3 个页签时每格 114px，滑块成了 2:1 的宽条，像一块灰补丁 | 每格限宽 96px（`--tab-count × 96 + 8`），页签少时胶囊自己收窄 |

**关于参考站的 `backdrop-filter: url(#ksu-lens)`**：那行在 Chromium 里
`CSS.supports` 返回 true、computed 值也原样保留，但**不产生任何像素变化**
（拿黑白竖条纹垫在底栏后面，开关这条声明截出来的两张图完全一致）。
所以没有把它抄进来 —— 多一层位移滤镜只会增加滚动时的 GPU 开销。
用户看到的「玻璃感」来自模糊本身 + 1px 亮边 + 顶光，不是折射。

拖动的手感参数（都在 `theme.css` / `App.tsx` 里）：6px 且横向为主才算拖、
越界位移上限 4px、系数 0.12、松手后 400ms 内的 click 一律忽略。
回归：`scripts/verify-tabdrag.py`（20 条，含「点击仍然生效」与「iOS 档不接管」）。

### 2. 缓存（`cache.ts`）

GET 默认缓存，TTL 按路径：搜索 5min、`/user/repos` 60s、actions/runs 15s、其他 `/repos/*` 60s。
写操作后 `invalidationPrefixes()` 决定清哪些；刷新按钮与轮询传 `{ fresh: true }` 绕过缓存。
**新增写接口必须同时扩 `invalidationPrefixes()`**，否则改完列表还是旧的。

### 3. 翻译（`translate.ts`）

四条通道，`auto` 顺序：**Edge → Azure（有密钥）→ MyMemory → Google**。

- **Edge**（默认首选）：`POST https://edge.microsoft.com/translate/translatetext?to=zh-Hans`，body 是 JSON 数组。**不要带 `from` 参数** —— 带上会把中文段落改坏；不带则服务端自动识别，已是目标语言的段落原样返回。免密钥、CORS `*`、单次 5 万字符、批量 40 条。**必须带浏览器 UA**，否则 400。
- 历史教训：老端点 `GET edge.microsoft.com/translate/auth` 已于 2026-07-30 下线，固定 404，别再尝试。
- 缓存键 = 通道 + 目标语言 + 内容哈希（中文默认不带语言段，兼容旧缓存）。
- 长段落先按通道上限切分再翻，单段失败只留原文，不能让整篇崩。
- **链接保活（v0.9.6）**：机翻只换 `block.text`，spans 一失效整段链接变死文字。解法在 `linkguard.ts`：翻译前把链接标签换成 ⟦标签⟧（U+27E6/27E7，实测 Edge 通道整存整取、标签还会被顺便翻译；**不要用数字序号**，会被中文化成「1个」），地址按出现顺序存数组，译文回来按出现顺序回填。占位符被通道吞掉时退回纯译文，不更糟。
- **参考式链接（v0.9.6）**：`expandLinkRefs` 在解析前把 `[文字][ref]`、`[文字][]`、`![alt][ref]`、快捷式 `[ref]` 展开成行内链接，`[ref]: url` 定义行收集后从正文剔除；围栏代码块内的定义与引用原样保留。LocalSend、SoftEther 这类 README 以前会吐一屏 URL。
- **GitHub 链接 App 内打开（v0.9.6）**：`mdlink.routeForGithubPath` 把 github.com 路径映射成 App 内 Route（repo/code/issues/pull/commits/actions/user），`SpanText` 有 `onRoute` 时优先 App 内跳转（收弹层、压路由），App 没有的页面（releases/wiki/discussions）与外站仍走外部浏览器。
- **更新通道（v1.1.0）**：`update-pref.ts` 只存一个 `ghx.update.mode`（`stable` / `beta` / `off`），旧键 `ghx.update.hint` 仅用于迁移（写过新键时同步旧键，回退旧版本语义不变）。正式通道仍走 `/releases/latest`；测试通道走 `/releases?per_page=30`，`pickBestRelease` 按**版本号**排（接口按创建时间排，补发的低版本 hotfix 会排在最前，照单全收取会把用户往回拽），同号时正式版优先。`isNewer` 在数字相同时把「预发布 → 同号正式版」算作升级，否则测试版用户会卡在 beta 上。切换通道后要立刻用新通道重查，且要把 `silentChecked` 置真 —— 否则启动副作用会再发一次请求。
- **限高 flex 列里的条目必须 `flex: none`（v1.0.4）**：`.toc-list` 是 `flex-direction: column` + `max-height`，`.toc-item` 又带 `overflow: hidden`（为了 `text-overflow: ellipsis`）。按规范，`overflow` 非 `visible` 时自动最小高度（`min-height:auto`）失效，条目就会被 `flex-shrink` 压到 14px 一条、文字只剩横切面。**以后凡是「限高 + 可滚 + 子项省略号」的列表，子项都写 `flex: none`（或 `flex: 0 0 auto`）**，要的是滚动而不是压缩。
- **GitHub 链接零外跳（v1.0.3）**：`routeForGithubPath` 不再返回 null —— releases / wiki / discussions / compare 这类 App 没有的页面给 `{kind:'webOnly'}`，由 `WebOnlyPage` 展示路径、复制地址、回仓库。`SpanText` 里 GitHub 目标即使没有 `onRoute` 也不会 `openExternal`（只给 `onBlocked` 提示）。**新加链接渲染时不要对 github.com 调 openExternal**，下载/附件上传除外。
- **没有仓库上下文时（v1.0.2）**：Issue 正文/评论、PR 描述与审核、通知评论、个人主页自述这些地方拿不到默认分支，走 `mdlink.resolveBareHref`：只认锚点、`mailto:`/`tel:`、绝对地址，相对路径一律不给跳（拼错地址比不给点更糟）。绝对 GitHub 地址照样映射成 Route，所以在这些页面里点 `github.com/o/r/issues/12` 也是 App 内打开。**新加 Markdown 渲染点时必须同时传 `ctx`（有仓库时）和 `onRoute`，否则链接会悄悄退回系统浏览器** —— v1.0.1 就是这里漏了，用户看到「部分跳转还是跳网页」。
- **行内格式保活（v1.0.1，v1.1.1 已被片段化取代）**：以前 `guardLinks` 只保链接，粗体/斜体在 `block.text` 里连标记都没有，译文一替换格式全丢（发行说明里 `**OpenAI Codex**` 变普通文字）。现在 `guardInline` 把 link/strong/em/del 统一换成 ⟦内容⟧，ctx 变成 `{ tokens: [{kind, href?}] }` 按出现顺序配对；code 不保护（通道会把命令当正文翻，语义本就不保）。token 数与 ctx 不符就整段降级 —— 宁可少格式，不可错配。
- **Issue / PR / 通知也翻（v1.0.3）**：`scope.issue` 默认开。Issue 正文与评论、PR 描述与审核意见、通知直读的评论都走 `useDocTranslation`，正文与评论各一套 hook（生命周期不同，混用会互相取消）。评论的译文是拍平后按块数切片还原的，所以每条评论的块数必须用同一份 `parseMarkdown` 结果。
- **裸 URL 也算链接（v1.0.3）**：`parseInline` 末尾过一遍 `linkifySpans`，把 text 段里的 `https://…` 换成 link span —— 以前只有 `[文字](地址)` 才算链接，手写 URL 翻完就变成点不动的死字。字符集排除 CJK 与全角标点。规则与 `linkifyUrls` 共用 `splitTextLinks`，只维护一份。guard 的 token 数因此变化，缓存命名空间升 `.g3`。
- **标题锚点（v1.0.1）**：发行说明爱写 `[English](#en-v1.3.10) | [中文](#cn-v1.3.10)` 配 `<h2 id="…">`。`parseMarkdown` 现在把显式 id 原样留下、普通标题按 GitHub 规则生成 slug（重名加 `-1`），`MarkdownView` 用它当元素 id，`onAnchor` 才能 scrollIntoView。以前标题 id 是下标式 `md-h-<i>`，这类目录全是死链。
- **名字不翻**：`needsTranslation()` 先问 `isNameLike()`。单段纯字母、无空格、且（camelCase / 带数字下划线 / 能按拼音音节表切完 / 三字母内无元音）就判定为名字，直接返回 false。原因：机翻拿到纯拼音会按音硬凑，`MiyoQian` 被翻成「美代倩」；这类简介翻了只会得到一句不存在的中文。`looksLikePinyin()` 用 DP 逐段切音节（拼音没有词边界，正则不可靠），会有误伤（`case` = ca+se），代价只是少一次没必要的翻译，可以接受。

### 4. 加速站（`mirrors.ts`）

两种路径风格，传错就 404：

- `path`：`{base}/{owner}/{repo}/...`（自建 Worker、gitproxy）
- `url`：`{base}/https://github.com/{owner}/{repo}/...`（gh-proxy 系）

**内置表只有官方直连。** 加速站一律由用户自己填，不预置 —— 包里带地址等于替那台服务器分发流量（v1.1.3 的起因）。`DEFAULT_MIRROR` 现在就是 `https://github.com`。

站点表存在 `ghx.mirror.store`：`{ overrides: {内置id→新地址}, custom: [自定义站点] }`。
启动时 `parseMirrorStore` → `migrateLegacyMirrorStore`（把旧版内置站的改地址搬成自定义站，**并从 `ghx.mirror` /
`ghx.mirror.speed` 里把旧版用过的地址接回 custom**）→ `setMirrorRegistry(effectiveMirrors(store))`，**注册表是模块级变量**，因为 `githubUrlAt(base)` / `rawUrlAt(base)` 只拿到 base，得靠它反查风格。
迁移只跑一次（`ghx.mirror.restored`）—— 否则用户删掉某个站，下次启动又会被测速快照补回来。
改地址/加站/删站都要走 `App.saveMirrorStore`，它会同步注册表并作废本轮测速结果。
从旧版本接回来的站带 `guess: true`：风格是猜的，候选里同时给 path 与 url 两种拼法，测速主拼法失败还会用 `altFor` 再试一次；用户在面板里选过风格后 `guess` 清掉。

### 5. 导航与页面

二级页面一律走**路由栈**（`routes.ts`）：`Route` 是判别联合，空栈 = 主界面。

```
repo / code / edit / commits / commit / issue / pull / issues / pulls / refs / actions / admin
user / notifications / search / profile / settings / tokens / audit
```

- `pushRoute` 会按 `routeKey` 去重（连点两下不会压两层）。
- 页签切换、文件内换 ref 用 `replaceTop`：换的是当前页，不该多一层返回。
- 仓库改名后要 `replaceTop` 成新名字，否则返回上一层会撞 404。
- `repoOf` 从路由反查仓库，`routeRepo` 用它 + `repos` 列表兜底造一个最小 `Repo`（从搜索/通知进来时列表里没有这条）。

`SheetName` 是给**真弹层**用的封闭 union（`add` `visibility` `update` `detail` `create` `releases` `forks` `workflow` `run` `repoPick` `sort` `readme` `mirrors` `compose` `logs`）。
**弹层只放「单层、无下钻」的界面**；需要继续下钻的一律升级成 `Route`（Issue 详情、文件浏览当初就是弹层，v0.5.3 全改成路由了）。

### 6. 传输层三个细节（`api.ts`）

| 能力 | 用法 | 坑 |
|---|---|---|
| 分页 | `request()` 返回 `link`，配 `paging.nextPage(link, 本页条数)` | WebView 可能读不到 `Link`，所以无 Link 时按「本页是否满页」推断 |
| 条件请求 | `{ conditional: true }` 发 `If-None-Match`，304 时 `notModified: true` 并复用缓存 | **条件请求必须绕过缓存读取**（否则直接命中缓存、根本不发请求），但成功响应仍要写回并更新 etag |
| 纯文本 | `rawText()`（diff、raw 文件），不进 JSON 缓存 | 体积可能很大，默认 2MB 上限并返回 `truncated` |

### 7. 下载链路（`download.ts` + 三个 Java 类）

三段路，各自有独立的坑，别把它们混成「下载」一件事：

**候选表**（`mirrors.ts` 的 `releaseCandidates` / `archive.ts` 的 `archiveCandidates`）—— 顺序是实测出来的，**不要在新模块里重排**。要点：用户自己填的站常驻、官方恒沉底、ZIP 只有 url 型站能吃 codeload。`slice(0, 6)` / `slice(0, 5)` 是探活成本的上限，加条目前先想清楚「多等一条要多久」。

**v1.1.3 起 `BUILTIN_MIRRORS` 只有官方直连，`KNOWN_RELEASE_PROXIES` / `KNOWN_CODELOAD_PROXIES` 都是空表。** 往里面塞地址等于替那台服务器做分发 —— 装了这个包的所有人都会默认走它，流量算在域名所有者账上（v1.1.3 就是因为自建站被滥用才清空的）。要加线路只能走「用户自己在面板里填」，存 `ghx.mirror.store`；单测需要具体线路时显式传参数或用 `setMirrorRegistry` 注册。老配置由 `migrateLegacyMirrorStore` 搬成自定义站，**只做加法，不许在升级时删用户地址**。

**分片**（`ChunkedFetch`）—— 必须 206 才切；每跳重设 `Range`；`Accept-Encoding: identity`；定位写入。`MAX_PARTS = 32`、`MIN_PART = 256 KiB`：界面最高档 32 路，实际片数还要被总长与最小片再夹一次；线路不认 Range 就退回单连接。

**断点续传**（`ResumeState`）—— 分片先 `setLength(total)` 预占，文件长度恒等于总长，**不能拿长度当进度**，所以每片单独记已写字节，落在 `xxx.part.resume`（2 秒一次 + 收尾落盘）。总长或片数对不上就作废。单连接用文件长度当起点，但必须先确认旁边没有分片账本，否则会把预分配的花文件当成下完。

**通知与前台服务**（`DownloadService`）—— 它是唯一能挡 Android 12+ Cached Apps Freezer 的东西，**不是「顺便加个通知」**。`handleOnDestroy` 只解绑监听、不取消下载；终态通知必须先 `DETACH` 再 `notify`，顺序反了等于没发。

`DownloadHub` 是进程级单例，`SharedPreferences` 里那份 `pending` 结果**取走即清空**，保证「界面已经没了时下载完成」也只记一次。

**另存**（`ExporterPlugin.saveDownload`，v1.5.4）—— 用户要拿到安装包，「把下载目录换成公共目录」是错的解法：`ChunkedFetch` 的并行与续传都建在可 seek 的 `File` 上，`content://` 给不了。正确做法是下完再拷一份，下载链路不动。Android 10+ 走 `MediaStore.Downloads`（`RELATIVE_PATH=Download/ghx`、`IS_PENDING` 占位），零权限；9 及以下没有这条免权限的路，降级成 SAF 面板而不是申请存储权限。安装始终用私有目录那份 —— `FileProvider` 不覆盖公共目录。

## 硬约束（违反就是返工）

1. **只做 Android APK**，不做 Web 版。基准尺寸 390×844（手机），第二形态是手表（Wear OS，见「手表适配」一节）；两者共用同一个 APK。
2. **不引入后端**、不做账号体系、不加遥测。凡需要 `client_secret` / webhook 接收 / FCM 的功能，一律标「需后端」不做。
3. **禁止自动 git commit / push**。做完只报告改动与未提交状态，等用户发话。
4. 破坏性操作（删仓库、公开转私有、批量改可见度、删分支）必须二次确认。
5. 新增纯逻辑必须有单测；总数只增不减。
6. 视觉只用 `theme.css` 的 CSS 变量。
7. 版本 patch +1，满 10 进 minor；每次改动都发 Release。
8. **Release 默认发预发布**（tag 注解里**不写** `<!-- release: stable -->`）。只有用户明确说「发正式」时才写那一行 —— 日常改出来的包不该占用 `/releases/latest`，也不该在别人手机里弹更新。

## 踩过的坑（别再踩）

| 坑 | 正确做法 |
|---|---|
| `useMemo` 写在提前 return 之后 | 钩子数量会变，改用立即执行函数或把钩子提到 return 之前 |
| `fallbackTab` 返回 `pipelines` 当内容页 | 先过滤掉 `pipelines` 再取首项 |
| MyMemory 整段超 450 字节被静默拒绝 | 先 `splitByBytes` 再翻 |
| 中英混排被 `hasChinese` 判成中文而跳过 | 用 `needsTranslation` 占比判定 |
| 429 直接判失败 | 退让重试 2 次（700ms、1400ms） |
| 仓库列表只拉 6 页 ×30 = 180 个 | 已改 100/页 × 最多 20 页 |
| 私有仓库 README 图片加载不出 | `<img>` 不带令牌；**v1.2.1 已修**：失败/4 秒超时后走 `contents` 取字节换 `blob:`（`lib/imagebytes.ts` + `ui/AuthImage.tsx`） |
| Edge 翻译带 `from=en` | 中文段落会被改写，必须省略 `from` |
| 加速站只在代码里写死 | 域名会换，必须支持 `overrides` 改地址 |
| 切账号后列表还挂着上一个账号的数据 | 页面本地状态（列表、搜索词、点星集合、分页游标）不跟着 client 变；换号要先清场，拉取时用请求序号挡旧响应（`StarsPage` / `HotPage` / `activate()`） |
| 只按 id 缓存 `GitHubClient` | 改过 API 地址后会拿到旧域名的实例；`ensureClient` 要比较 `client.baseUrl` 与当前配置 |
| 浏览器预览与真机行为不同（CORS / 302 / zip） | 涉及下载、日志、原生请求的功能必须真机验证 |
| `GET /repos/{o}/{r}/contents/{path}` 目录返回**数组**、文件返回**对象** | 先 `getMeta` 判 `Array.isArray`，别直接当对象读 `.content` |
| `GET /issues` 会混进 PR | 用条目的 `pull_request` 字段过滤 |
| `PUT /issues/{n}/labels` 是**整体替换** | 提交时必须带上没动过的标签 |
| `POST /issues/{n}/assignees` 只加不减 | 想表达「最终名单」用 `PATCH /issues/{n}` 带 `assignees` |
| 锁定/解锁后立刻重拉详情会拿到旧值 | 按请求结果本地置位、失败回滚，别重拉 |
| `mergeable` 初始是 `null`（后台在算） | 2 秒后重取一次 |
| `PUT/DELETE /contents/{path}` 不带 `sha` | 带 sha 当乐观锁，冲突是 409 |
| UTF-8 内容用裸 `btoa` | 用 `encodeBase64Utf8`（分块，防 `fromCharCode` 爆栈） |
| 写 `.github/workflows/*` 缺 `workflow` scope 返回的是 **404** | `writeErrorHint` 单独解释 |
| 分支名带 `/` 时整段 `encodeURIComponent` | 改名接口是单参数，必须整段编码；`git/refs` 路径按段保留 |
| `POST /git/refs` 建的是**轻量标签** | 附注标签要先 `POST /git/tags` |
| 删除发行版不会删 tag | 界面给「同时删除标签」勾选，默认勾上 |
| `uploads.github.com` 没有 CORS 头 | **App 里不做上传**，只给网页入口（curl 直传 201 说明端点本身没问题） |
| 日志接口 302 到预签名 zip，浏览器必挂 | 真机走 `CapacitorHttp`（`responseType: 'arraybuffer'`）+ `fflate`，浏览器给降级说明 |
| 通知/Watch 用 fine-grained 令牌必 403 | `canUseNotifications(scopes, kind)` 提前判断并解释 |
| 给 `workflow_dispatch` 引 `js-yaml` | 只为 `inputs` 那一小块手写解析就够，解析失败降级成「只填 ref」 |
| 切账号只换 `client` | 路由栈、仓库列表、未读数、搜索词会留上一个账号的；统一在 `activate()` 里清，别分散到调用方 |
| 新账号没有本地快照时 | `activate` 必须先 `setRepos([])`，否则 `snap` 为 null 分支会把旧账号的列表留在界面上 |
| 新增令牌后直接 `activate` | 多账号时会把正在用的账号踢掉；只在「当前没有账号」时自动激活 |
| 大屏直接铺满 | `.app` 用 `--content-max` 居中（620 / 760 两档），弹层同步；否则平板上拉成一条横幅 |
| 锁 `user-scalable=no` | 阻碍系统字号放大，已放开到 5 倍 |
| 全屏后键盘盖住输入框 | `decorFitsSystemWindows(false)` 让 `adjustResize` 失效，自己吃 `ime` insets 写 `--inset-ime` |
| 用 `StatusBar.hide()` 做沉浸式 | 只藏状态栏、不设 behavior；改用 `ImmersivePlugin`（`WindowInsetsControllerCompat`） |
| 直接用 `env(safe-area-inset-*)` 让位 | Android WebView 多数恒为 0，必须原生注入 `--inset-*` 再 `max()` |
| 把 `adjustMarginsForEdgeToEdge` 设成 auto | 会给 WebView 加四边 margin，全屏失效；保持 `disable` |
| 以为 Capacitor 能顺移到鸿蒙 | ArkWeb 没有 `androidBridge` 也没有 `messageHandlers.bridge`，自造桥等于复制一份无人维护的私有协议；走 ArkWeb 套壳（`docs/harmony.md`） |
| 平台判定把鸿蒙放最后 | ArkWeb 里 `Capacitor.getPlatform()` 返回 `web`，鸿蒙必须排第一，否则永远判不出来 |
| ArkWeb 里用 `navigator.clipboard` | 加载的是 `resource://rawfile`，非安全上下文，通常是 `undefined`；走 `clipboard.write` 桥 |
| 同步 `rawfile/www` 用增量拷贝 | 会留下旧 chunk 名，白屏时极难查；整份替换 |
| 回车上只读 `e.isComposing` | React 合成事件把它裹在 `nativeEvent` 上；三取并集（`isComposing` / `nativeEvent.isComposing` / `keyCode === 229`） |
| 组词时只挡防抖不补发 | `compositionend` 要用 tick 补发一次，否则用户选完词界面停在旧结果上 |
| 用 `scrollbar-width: thin` 收窄桌面滚动条 | 仍然占位（Windows 常驻 15px），只是窄一点；要 `::-webkit-scrollbar` + `border: transparent` + `background-clip` 做成浮层 |
| Electron 只在 `close` 存 `getBounds()` | 最大化窗口存的是全屏尺寸，重开成「全屏的普通窗口」，按还原反而缩小；要一并存 `maximized` |
| 觉得"12 秒没数据就换线路"是在帮用户 | 那是在替用户做决定：他选的 A 站被悄悄换成 B 站，下到的东西不是他要的。超时只报错，不换线 |
| 交给浏览器前先 HEAD 探活挑一条 | 未探活期间按钮处于 `probing`、`busy` 又不含这个状态，界面就是「点了没反应」；而且探活结果会覆盖用户的手选 |
| 把 `CONNECT_MS` 压到 8 秒 | 国内到 github 的握手常落在 8–15 秒，8 秒一到就掐等于自己把能连的线路判死 |
| 以为 Electron 会自动弹右键菜单 | 不会，默认 `context-menu` 什么都不做，得自己 `Menu.buildFromTemplate().popup()` |
| 把两个 APK 塞进同一个 artifact | Artifacts **只能整包 zip 下载**（`upload-artifact#3`，API 的 `archive_download_url` 同样只给 zip），要「按包下」只能一个包一个 artifact |
| 以为 Artifacts 会在运行页面展开 | 运行页只有右侧一串下载链接，不写 `GITHUB_STEP_SUMMARY` 就得展开 job 翻日志才知道出了什么 |
| 给 `Route` 加了 kind 却忘了加渲染分支 | 生成侧（`mdlink` / `clipboard-link`）会老老实实返回它，`App.tsx` 没有分支就是**整屏空白**，还要多按一次返回。`github.com/o/r/issues` 就是这么白了两版。跑 `scripts/verify-routes.py` |
| 给 `issues` / `pulls` 补一个独立页面 | 它们本来就该是仓库页签（`RepoPage` 按 `tab` 渲染），补独立页面会多一层返回、多一份滚动位置；该做的是进栈前 `withListTab` 归一 |
| 用「在 GitHub App 中打开」替掉「在浏览器打开」 | 前者走 `github.com`，这批用户恰恰打不开它。没装 App 就等于没有外链出口。要留一条走 `repoPageUrl(mirror, …)` 的 |
| 觉得 `.git` 克隆地址在手机上没用 | 用法是「这儿找到、粘到电脑上 clone」。丢掉它只省一行代码，用户要多手改一次 |
| 用 `npx tsc --noEmit` 做类型检查 | 根 `tsconfig.json` 是 `{"files": [], "references": [...]}` —— 空 files + 只用 references，`--noEmit` 在根上**什么都不检查**，永远是 0 错。必须 `tsc -b`（= `pnpm typecheck` = `pnpm build` 的前半段）。这个假绿让一个 `openHomepage is not defined` 混进了构建，用户点「打开主页」直接白屏 |
| 只跑 tsc 就认为改得对 | tsc 抓的是「名字没了」，抓不到「名字还在但语义反了」。`openHomepage` 被改成只复制之后，按钮还叫「打开主页」—— 类型完全正确，行为完全错。这类要看门禁脚本里的**行为**断言 |
| 摘要里的体积写死成 MB 数字 | 半年后就是错的；用 `stat -c%s` 现算，文件缺失时写「未产出」而不是留空 |

## 版本与发布

- 版本号只在 `package.json`；`scripts/sync-version.mjs`（`pnpm cap:sync` 会调）把它同步到 `android/app/build.gradle` 的 `versionName` 与 `versionCode`（`major*10000 + minor*100 + patch`）。两处要一致。
- **README 只写「现在是什么样」，不写版本更新历史**：每个版本改了什么写在 tag 注解、`ROADMAP.md` 与 `docs/HANDOVER.md` 里。README 里再出现「上一版 / v1.x 改了什么」的段落就是跑偏了 —— 那是 Changes 该干的活，堆在自述里会让第一次来的人看不到重点。
- 流程：改代码 → `tsc -b` → `vitest run` → `pnpm build` → 提交推 `main` → 打**注解 tag** 推上去。CI 见到 `refs/tags/v*` 才构建签名 APK 并 `softprops/action-gh-release` 发版；普通 push 只留 workflow artifact，**Releases 页不会出现新版本**。
- **打 tag 只许用这一行，`--cleanup=verbatim` 不能省**（省了正文里的 `### 小节` 会整行消失，见下条）：

```bash
git tag -a v<X.Y.Z> --cleanup=verbatim -F /tmp/tagmsg.txt
git push origin refs/tags/v<X.Y.Z>
```

  推完必须回验一次正文：`GET /repos/{o}/{r}/releases/tags/v<X.Y.Z>` 看 `body` 里小节标题还在不在 —— CI 只会照抄 tag 注解，注解缺了正文就缺了。
- **正式版与预发布的开关写在 tag 注解里**：默认 `prerelease: true`（不占 `/releases/latest`、不催别人升级）；注解里出现 `<!-- release: stable -->` 时 CI 走另一条发布步骤，`prerelease: false` + `make_latest: true`。HTML 注释在 Release 页面渲染时看不见，所以机器标记和给人看的说明可以放在同一份注解里。
- **这一行最容易漏，漏了也不报错**：Release 页面看着完全正常，只是静默发成了预发布，`/releases/latest` 还停在上一个版本 —— 只有主动 `GET /releases/latest` 比对 tag 名才看得出来。v1.5.2 就这么漏过一次。推送后才发现时**不要重推 tag**（会再跑一遍完整构建并覆盖资产），直接 `PATCH /releases/{id}` 传 `{"prerelease": false, "make_latest": "true"}`。
- 发版说明直接取 tag 注解（`%(contents:subject)` + `%(contents:body)`），所以内容写在 tag 里，不写进代码。
- **`git tag -a -F notes.txt` 默认 `--cleanup=strip`，会把以 `#` 开头的行当注释删掉** —— 正文里的 `## 小节标题` 会整行消失，Releases 上只剩连成一片的段落。v0.7.7、v0.8.2、v1.5.0 都踩过（每次都是事后用 `PATCH /releases/{id}` 补正文）。**根因不在 CI 也不在 `%(contents:body)`，是 tag 对象里本来就没有那几行** —— 先 `git tag -l --format='%(contents)' vX.Y.Z` 确认，别去改 workflow。
- 一旦 tag 推上去，`main` 上的后续文档修正不会进这个 Release 的正文与源码包；要改正文用 `PATCH /repos/{owner}/{repo}/releases/{release_id}`（按 tag 名的端点只支持 GET，会 404）。
- 推送镜像偶尔 `cannot lock ref`：推临时分支上传对象，再 `PATCH /git/refs/heads/main`（`force:false`）。
- **当 `github.com:443` 不通时（这个环境长期如此），`git push` / `git fetch` 会超时（22 MB 的字体对象尤其），改走 Git Data API**：

```bash
TOKEN=<PAT> BASE=<本地上一个提交，如 HEAD~1> python3 scripts/push-via-api.py
```

  脚本做的是 blobs → trees → commits → `PATCH /git/refs/heads/main`。`BASE` 有两个硬条件：①必须是**本地**存在的提交（要 `git rev-parse` 得到，填远端 sha 会抛 `CalledProcessError`）；②它的**树必须与远端 main 的树相同**，脚本会先比对，不一致就退出以防覆盖别人的提交。正常情况就是 `HEAD~1`。**结果：本地与远端的树相同、commit hash 不同**，属于预期。等直连恢复后再 `git fetch gh main && git reset --soft gh/main` 对齐。
- **tag 也要经 API 建**（本地 tag 推不上去）：`POST /git/tags`（附注对象）→ `POST /git/refs`（`refs/tags/vX.Y.Z`）。`object` 必须用**远端** main 的 sha，不是本地 HEAD，否则 CI 检出的是不存在的提交。
- `git tag -a -F -` 的正文用 heredoc 时加 `--cleanup=verbatim`，否则 `#` 开头的行会被当注释删掉。

## Copilot 调研结论（2026-11，别再试一遍）

| 路径 | 结果 |
|---|---|
| `GET /copilot_internal/v2/token` | 对 PAT **404** |
| `https://api.githubcopilot.com` 直连 | 400 `Personal Access Tokens are not supported` |
| `GET /copilot_internal/user` | 能读套餐，但拿不到可用于推理的 token |
| GitHub Models | 2026-07-30 停服 |

→ App 里做不了「登录 Copilot」。替代方案是自带 OpenAI 兼容大模型（DeepSeek / 通义 / Kimi / 硅基流动，跨域实测可用，密钥复用现有保险库），属下一批。

## 现在到哪一步了

- 已发布 **v0.5.3**：ROADMAP 里 P0 六项 + P1 六项全部落地 —— 路由栈底座、Issues、PR、代码浏览与编辑、提交历史、分支/Tag、Actions 日志与产物、通知、全局搜索、用户主页、仓库设置、发行版编辑。单测 467 → 564。
- **v0.5.4**：多账号切换（顶栏账号名 / 个人页卡片 → 面板，切换时清路由与列表）+ 多设备适配（620/760 两档居中、safe-area、横屏矮屏、放开缩放）。单测 564 → 584。
- **v0.5.5**：磨砂玻璃底栏、热门/星标简介机翻（抽 `desc.ts` 统一取数）、图标与启动图重绘、README 截图入库；顺手把「检查更新」指向 `zjkl0330/ghx`。单测 584 → 597。
- **v0.5.6**：底栏改成「厚度优先」的磨砂（当时误判 `backdrop-filter` 不执行）；锁掉双指缩放（`viewport` + `MainActivity` 两处），系统字号不受影响。单测仍 597。
- **v0.5.7**：底栏砂面颗粒加粗到肉眼可见，底色略降。
- **v0.5.8**：底栏换成真模糊的液态玻璃（0.62 底色 + `blur(64px) saturate(180%)`，误判的根源是 headless 截图不渲染 blur）；图标改 22px 实心剪影；横屏取消 620px 限宽改铺满，底栏收窄到 460px 居中，消掉两侧白边；`shots.py` 固定有头浏览器并补浅色底栏特写。单测 597。
- **v0.5.9**：底栏底色 0.42 + `blur(34px) saturate(200%)`（半径再大就只剩均匀灰雾），选中药丸同步降到 0.5；横屏媒体查询去掉高度条件，任意高度都铺满；主题里补深色 `windowBackground` / `navigationBarColor`，堵系统栏白边。单测仍 597。
- **v0.6.0**：新增「下载源码 ZIP」（`src/lib/archive.ts` 生成四条候选 + HEAD 探活）与「打开仓库」（`repoPageUrl` 统一走能翻页的镜像）；仓库页 chip 从横向滚动改成换行；仓库页补 `mirror` / `onToast` 两个属性。新增 24 项单测，总数 621。
- **v0.6.1**：应用图标换成 GitHub 官方 mark 反色（白底 + 深色圆盘 + 白猫，标记占底板 58%）；启动图与 `splash_background` 同步改白，Android 12+ 的 `windowSplashScreenBackground` 一起；新增 `window_background`（#0D1117）承接 `windowBackground` / 系统栏色，避免白底启动屏把横屏白边带回来。单测仍 621。
- **v0.6.2**：全屏铺满（`setDecorFitsSystemWindows(false)` + 原生 insets 注入成 `--inset-*`，`adjustMarginsForEdgeToEdge: 'disable'`）+ 沉浸式全屏开关（自写 `ImmersivePlugin`，`WindowInsetsControllerCompat`）；键盘改用 `ime` insets 让位、底栏淡出；底栏玻璃按「对比度 1.03:1 / σ 超过胶囊高度 / brightness 空操作」三个实测结论重做（tint 0.26 + `blur(12px)` + conic 镜面环 + 背后 `.glass-backdrop` 压暗层）。设计依据见 `docs/liquid-glass-and-edge-to-edge.md`。新增 2 项单测，总数 623。
- **v0.6.3**：修好用户主页（旧版 `<img>` 无尺寸约束把整页撑爆，现在头像与仓库行都按列表页结构）；用户搜索结果补头像 / 组织徽标 / 箭头，`name` 图标（不存在）换回 `user`，关键词自动去前导 `@`；用户主页扩展（关注者与正在关注可点开列表、仓库三种排序 + 只看源仓库 + 加载更多、公司/位置/博客/X/加入成行且外链可开）；仓库详情与仓库页的 owner、Issue/PR 作者与审核人可点进主页；拆分 `.badge.count` 修掉仓库标签被染红。新增 `users.ts` 与 `UserListSheet`，单测 623 → 657。
- **v0.6.7**：热门提速。`hotCache.ts` 按 (range, lang) 存快照，三层（模块内存 / Preferences / api 请求缓存），切换 740ms → 27–31ms 且 0 请求；首屏出数据 1.5s 后空闲预取另外两个时间段；10 分钟内不发请求，超过先渲染再静默刷新；冷启动 147ms（旧 868ms）。`HotPage` 增加骨架行与 3px 刷新条，`loaded` 与 `refreshing` 分开表达「没内容」与「在更新」。落盘只写公开仓库（剔除 private / disabled / permissions），删账号时 `clearHotCache` 一并清。单测 686 → 709。
- **v0.6.6**：安装包下载改成多候选 + 探活（当前镜像 → gh-proxy.com → ghfast.top → 官方直连），只有 2xx 才算通；此前单条地址直交浏览器，自建站资产偶发 522 时用户只看到白页。`headReachable` 判定由 `< 400` 收紧到 `< 300`。单测 682 → 686。
- **v0.6.5**：浅色底栏真正透出来 —— 根因是镜面环和半透明底色挤在同一组 `background` 里，`border-box` 的 conic 从 padding-box 底下透出来把整块垫成白板；改成 `::after` 蒙版只留 1px 边，浅色 0.20 底色 + `blur(6px)`。仓库详情「复制克隆地址」改为「复制仓库地址」（网页地址，不带 `.git`）。简介机翻新增名字识别（`isNameLike` / `looksLikePinyin`），拼音不再被音译成汉字。`shots.py` 截图前先把整行挪到底栏正中。单测 678 → 682。
- **v0.6.4**：启动动画重做 —— 旧系统改用 `windowBackground` + layer-list（`android:background` 对窗口不生效，之前开屏会先闪一下默认底色）；Android 12+ 换专用矢量启动图标（正圆白底 + 深色猫，不再复用自适应图标前景层）；新增 `values-night` 深色启动屏；`index.html` 内联首屏遮罩与系统 splash 同构图同尺寸，保险库就绪后淡出，中间不再有白屏。外观新增六组选项（强调色六选一、底栏悬浮/通栏、底栏文字图文/仅图标、背景纯色/氛围光、玻璃三档、动效两档），全部存 localStorage 并在首屏内联脚本里先应用一遍。新增 `appearance.ts` 与 `boot.ts`，单测 657 → 678。
- **v0.6.8**：修「顶栏钻进状态栏」。根因是 insets 竞态 —— 启动那次 `evaluateJavascript` 落在 `about:blank`，变量随导航丢失，而 400/1600ms 的补推被 `lastTop` 去重直接 return，`--inset-top` 永久为空。现在补推 force，覆盖 300/900/2000/4000ms，`onResume` 再补一次，React 就绪后由 `Immersive.syncInsets` 主动要一次；换算抽成 `InsetsBridge`。设置页外观卡片加实时预览（真的 `.tabbar` 改绝对定位，跟随全部 `data-*`）。单测仍 709。
- **v0.6.9**：三个东西。
  - **主页自述**：`UserPage` 之前只拉 user + repos，GitHub 个人主页那份 README（在 `{login}/{login}` 同名仓库里）从来没请求过，所以一直是空的。新增 `ProfileReadme`，内联渲染 + 300px 折叠 + 图片加速，自己账号能编辑。`ReadmeFile` 补了 `sha`（编辑不带 sha 会被 GitHub 当新建，回 422）；`branchFromBlobUrl` 从 `html_url` 反推分支，省一次 `GET /repos`。
  - **数据看板**：`stats.ts` 纯函数 + `DashboardPage`。底栏页签 `dashboard`（默认收起，`TAB_DEFS` 里加）。只有一张 SVG 柱状图，其余是 div 拼的条 —— 不引图表库。口径：语言按仓库数不按 star、提交按 `distinct_size`、日均的分母是事件覆盖天数而不是窗口。日历格子可点（明细走 `dayBreakdown`，与格子同口径）；Star 排行默认 5 条 + 「全部 N 个」展开。
  - **错误边界**：`Boundary.tsx` 包住页面区、留在底栏之外。起因是真实白屏 —— `/users/{o}/r` 返回 `{}` 时 `[...list]` 抛 TypeError，React 卸掉整棵树，连底栏都没了。现在崩的是那一页，导航还在，`resetKey`（路由键 / 页签）变化自动清错。
  - 顺手：`MarkdownView` 支持 `mirror`（Issue/PR 正文图片也能加速）；`<h1 align=center>` 识别成标题；`--text-dim-rgb` / `--chart-issue-rgb` / `--chart-pull-rgb` 三个新变量。
  - **踩过的坑**：代理或镜像忽略 `page` 参数时会把同一页回三遍，事件数直接翻三倍还误判成「已取到 300 条上限」→ `mergeEvents` 按 id 去重；跨域下 `x-ratelimit-*` 读不到是因为没 expose（截图 mock 已补）。
  - 单测 709 → 759。
- **v0.7.0**：修真机上刷出 `Failed to fetch` 的红条。根因不在 GitHub —— 断网 / 切基站 / 代理抖一下时，`fetch` 直接 reject 一个原生 `TypeError`，文案按内核不同（Chromium `Failed to fetch`、老 WebKit `Load failed`、Firefox `NetworkError…`），而 `api.ts` 没接住，`(err as Error).message` 原样进了红条。
  - 新增 `NetworkError`（`status = 0`，和 GitHub 的 4xx/5xx 区分开）+ `isNetworkError`；`request` / `rawText` 统一走 `send()` 包住网络层失败，`navigator.onLine === false` 时说「设备已离线」。
  - `send()` 对 **GET 重试一次**（默认 400ms，`retryDelayMs` 可注入）—— 手机上的失败多半是瞬时的；写操作不重试，重发可能建出重复仓库 / 重复评论；`AbortError`（切页、卸载）原样抛出。
  - 列表错误条：已有数据时改成「刷新失败：…。下面是上次拿到的列表」，右侧加 `.warn-retry` 重试按钮。
  - `translate.ts` 四个通道全挂时不再拼四遍 `Failed to fetch`，统一成「翻译服务连不上」。
  - 实测（390×844，Playwright 把 `/user/repos` 改成 `route.abort('failed')`）：请求 2 次、列表 20 行不丢、文案中文、重试按钮 1 个、网络恢复后错误条消失。单测 759 → 766。
- **v0.7.1**：文件页补动作能力。原先只有「编辑」一个按钮，复制、查找、下载、字号全没有。
  - 新增 `lib/code-view.ts`：阅读偏好（字号 12/13/15 + 折行）的解析与序列化、`findHits` / `splitHighlight` / `groupHitsByLine` / `stepHit`、`blobUrl`、`fileStats`。全部纯函数，29 条单测。
  - 文件信息栏改成一排：路径 + 查找 + ⋯ + 编辑。查找栏独立一条（`filebar` 塞不下输入框），计数用 `cur/total`，当前命中 `scrollIntoView({block:'center'})`。
  - 「⋯」面板：复制内容 / 复制链接 / 复制路径 / 在浏览器打开 / 下载原文件 / 提交历史，加字号与折行；复制带 `execCommand` 兜底，WebView 拒绝 Promise 时仍能成。
  - 面板抽成公共块，图片与二进制复用（原来这两类只能看）；图片预览抽 `FileImage`，加速地址失败自动回退原图。
  - 默认字号 10.5 → 13（真机上偏小）；`.code-no` 改 `min-width` 自适应，三位数行号不再被裁。
  - 实测（390×844）：199 行文件、查找 `1/39 → 2/39`、39 处高亮、关闭后 0 残留、剪贴板 3664 字符与原文件逐字一致、字号 13→15、折行 `white-space: pre-wrap`、偏好落盘 `{"size":15,"wrap":true}`；图片面板 5 个动作（无文本专属项）。单测 766 → 795。
- **v0.7.2**：按 `ROADMAP.md` 的功能池推荐接了三件 —— Gist、Issue 模板、仓库内搜索。
  - `lib/gists.ts`：`gistFiles`（README 优先）、`gistTitle` / `gistLanguage` / `gistBytes`、`draftFromGist`、`validateDraft`（空名 / 重名 / 带斜杠）、`filesPatch`（只发改动项；删给 `null`；改名 = 旧名 `null` + 新名内容）、`filesCreate`。19 条单测。
  - `lib/templates.ts`：手写 YAML 子集解析（`key: value` / `- ` 列表 / 两层嵌套 / `|` `>` 块标量 / 引号内 `#` 不当注释）；frontmatter 与 Issue form 都转成 `IssueTemplate`；`renderIssueForm` 把字段拼成 `### 标题` + `- [ ]` 清单 + placeholder 注释。22 条单测。
  - `GistsPage` / `GistPage`：列表带私有徽标，详情可 star / 复制全部 / 复制链接 / 浏览器打开 / 删除（二次点击确认），编辑态多文件增删改名。新建用空 id 直接进编辑态，保存后 `replaceTopTo` 换成详情，返回不会回到空表单。
  - `ComposeSheet`：Issue 顶部加模板 chips（`config.yml` 排除、大写/小写目录都试、坏模板跳过不阻断）；PR 模板自动预填并显示用了哪个文件。模板带的标签随创建提交，GitHub 回 422 时去掉标签重试一次。
  - 搜索：`Route.search` 加 `repo?`，从仓库页放大镜进入后锁定 `repo:o/r`，类别收窄为代码 / Issue / PR / 提交；代码结果 `onOpenCode` 直接开文件，提交结果 `onOpenCommit` 直接开提交（原来都只回仓库根）。
  - `lib/clipboard.ts`：从 `CodePage` 抽出 `copyText`，Gist 复用。
  - 实测（390×844，Playwright + 真构建产物）：Gist 列表 2 行 → 详情 208 B / 2 评论 → 编辑只发 `ci.yml` 且描述更新 → 新建 POST `hello.txt`（私有）→ 删除二次确认后 DELETE 发出；模板 chips `空白 / Bug report / 功能建议`，套用后标题 `[Bug] `、正文含 `### 复现步骤` 与 `- [ ]`；限定搜索请求带 `repo%3Azjkl0330%2Fghx`、结果 2 行、点击进文件页显示行号内容。单测 795 → 841。
- **v0.7.3**：按 `ROADMAP.md` 的功能池推荐接了三件 —— Issue/PR 高级筛选、贡献日历、里程碑。
  - `lib/issue-filter.ts`：`IssueFilter`（作者 / 指派 / 里程碑 / 标签 / 近 N 天）、`buildIssueParams` 拼服务端 query（**作者要传 `creator` 不是 `author`**，后者是搜索 API 的限定符，写错会静默失效）、`matchesFilter` 客户端兜底（PR 端点不支持这些参数）、`activeCount` / `filterSummary` / `sinceLabel`。29 条单测。
  - `lib/milestones.ts`：`milestoneProgress`（空里程碑返回 0 而非 NaN）、`dueInfo`（7 天内 `soon`、过期 `over`、已关闭不标红）、`setMilestone` 走 `PATCH /issues/{n}`（无专用端点，传 `null` 移出）。18 条单测。
  - `stats.ts`：`contributionGrid`（13 周 × 7 天，列从周日起，`future` 标今天之后；用 `Date.UTC` 的日历坐标推算避免时区挪一天）+ `gridLevel`（固定阈值 1 / 2-3 / 4-6 / 7+，不用分位数 —— 分位数会让整体很闲时也出深格子）。12 条单测。v1.4.1 补 `dayBreakdown`（选中那天的类型拆分 + 仓库聚合，与格子同口径），7 条单测。
  - `IssueFilterSheet`：作者 / 指派（我·无人·已指派）/ 里程碑（带百分比）/ 时间四段；Issue 与 PR 共用，PR 侧写明「只能在这一页里筛」。
  - `IssuesPage` / `PullsPage`：状态分段右侧加漏斗按钮（有条件是「筛选 N」），下方一行摘要 + 清除；标签 chips 并入 `adv.label`，与弹层同一份状态。
  - `IssuePage`：加「里程碑」按钮与选择区，pill 用新的 `.detail-pills`（`.pill` 自带 `margin-left:auto`，多个会各占两端）。
  - `DashboardPage`：`ContributionGrid` 用 SVG（正方形格子，`viewBox` 等比缩放），`fill` 走 `--grid-0..4` 五个 CSS 变量；下方给总数 / 活跃天数 / 单日最高与口径说明。
  - 实测（390×844，Playwright + 真构建产物）：日历 91 格 / 5 个未来虚线格 / 共 158 次 / 活跃 51 天；Issue 4 行 →「无人指派」2 行且请求带 `assignee=none` → 叠加「近 7 天」1 行且带 `since` → 清除回 4 行无摘要；里程碑 PATCH `{milestone:2}`，pill 从「v0.7 收尾」变「v0.8 计划」且旧的消失；PR 2 行 → 作者我 1 行。单测 841 → 900。
- **v0.7.4**：功能池里的三个小成本项 —— 提交列表分页、README 目录、仓库置顶。
  - `code.ts`：`listCommitsPage` 返回 `{ items, next }`，`next` 走 `paging.nextPage`（有 `Link` 按 `Link`，没有就按「本页满 30 条」推断）；`mergeCommits` 按 sha 去重 —— force push 后分页边界会吐重复项，不去重会出现重复行与虚高条数。`listCommits` 保留为包装，调用方不需要改。11 条单测。
  - `lib/toc.ts`：`buildToc` 只收 1–3 级标题、按**最小级别**归一化 `depth`（很多 README 从 `##` 起，照 level 硬编码会让整排缩进一格）、少于 3 个标题直接返回空、最多 40 条；`tocAnchor(index)` 用块下标当锚点（同名标题很常见，slug 会撞）；`activeHeading(offsets, scrollTop, slack)` 返回已越过顶部留白的最后一节。17 条单测。
  - `lib/pins.ts`：`parsePins` 只认 `owner/repo` 形态、去重、上限 60，脏数据一律丢；`togglePin` 大小写不敏感；`applyPins` 把置顶项按**添加顺序**提到最前，其余保持当前排序；`pinKey(accountId)` 按账号分片。21 条单测。
  - `CommitsPage`：底部换成分页按钮，累积合并；刷新一律回第 1 页（用户点刷新是要最新的，不是接着翻）；翻页失败单独一条错误条 + 重试。
  - `ReadmeSheet`：目录按钮只在标题 ≥3 时出现。**目录必须是覆盖层**：先做成 `.sheet` 里的 sticky 面板，它占高度会把正文整体下移，跳转位置按「有目录」的布局算，一收起就偏一屏（实测 scrollTop 从 1804 变 0）。现在 `.toc-mask` 是 `position:fixed`，不参与布局。
  - `RepoList`：行尾 `.pin-btn` 放在 `.row-main` **之外**（放在里面长仓库名会把钉子挤出屏幕），`e.stopPropagation()` 防止顺手打开仓库；置顶行加 `pinned` 类画左侧竖线，不用 `:has()`（minSdk 23 的旧 WebView 不认，会静默丢整条规则）。
  - 置顶不写审计：一天能点十几次，会把真正的写操作淹掉。
  - 实测（390×844，Playwright + 真构建产物）：置顶 `esp32-wol` → 排首、有 `pinned` 类、toast 正确；钉第二个后 `[esp32-wol, niuma, ...]`（按添加顺序）；**刷新页面后仍是这个顺序**（落盘生效）；取消后回到原位；提交历史 30 → 60 → 72 条，末页显示「已到最早一条，共 72 条」；目录 9 条、点「常见问题」滚动 0 → 1804、重开目录高亮「常见问题」、面板自动收起；console 零报错。单测 900 → 941。
- **v0.7.5**：功能池里的另外三项 —— 通知直读、搜索命中高亮、批量操作扩展。
  - `notifications.ts`：`threadComments`（Issue 与 PR 共用 `/issues/{n}/comments`，取最近 8 条）；`threadNumber` 解析 `/issues/12` 与 `/pulls/7` 两种 URL；评论**显式按 `created_at` 排序**而不是 `reverse()` —— 镜像偶尔忽略 `direction=desc`，靠 reverse 会把顺序弄反；`isFreshComment` 标 24 小时内。
  - **修了一个存量 bug**：`subjectTarget` 原来只匹配 `/issues/(\d+)`，而 PR 的 `subject.url` 是 `/pulls/7`，于是 PR 通知点进去落到仓库首页。现在两种都认，`PullPage` 能正常打开。
  - `search-ext.ts`：`highlightTerm` 从查询串里剔掉 `key:value` 与 `key:"a b"`，取剩下的第一个词。整串丢给查找栏一条都匹配不上（文件里没有 `repo:` 这种字面量）。
  - `routes.ts`：`Route.code` 加 `find?`，`routeKey` 带上它；`CodePage` 加 `initialFind`，**等文件加载完再开查找栏**（提前开会拿到空行数组，计数显示 0/0），用 `seeded` ref 防止重渲染时反复重置。
  - `repos.ts`：`BatchAction` 封闭枚举（visibility / archive / unarchive / topics）+ `planBatch`（纯函数，先算出 label / destructive / blocked / skip）+ `runBatchActions`（串行 + gap，逐条回执）。`runBatch` 保留为可见度专用包装，行为不变。
  - 加话题必须先 GET 再合并：`PUT /repos/{o}/{r}/topics` 是**整体替换**，直接写会把仓库原有话题全冲掉。`mergeTopics` 做归一化 + 去重 + 20 个上限。
  - `BatchSheet`（三态：确认 / 执行 / 结果）取代 `VisibilitySheet`（已删）；`BatchPickSheet` 放归档、取消归档与话题输入。警告文案按动作区分：转私有说「失去 star」，归档说「变只读」。
  - `IssuePage` 对缺失 `labels` 兜底（`issue.labels?.length ?? 0`）：mock 数据缺字段时整页会白屏，真实环境虽有但畸形响应同样会炸。
  - 实测（390×844，Playwright + 真构建产物）：通知 2 条 → 面板 2 条评论（Markdown 标题块与引用块都渲染、24 小时内标绿）→ 标记完成后列表剩 1 条且 DELETE 真的发出 → 第二条（PR）「打开完整页面」到 `#7` 且标题正确；搜索 `useState` → 1 条结果 → 文件页查找栏自动打开 `1/41`、41 行高亮、当前命中 1 行；批量选 2 个 → 更多 → 归档（黄色只读警告、红色确认按钮）→ 两条「已完成」→ 归档后列表只剩未归档的；话题输入 `React, 工具` 解析出 `react`（中文按 GitHub 规则丢弃）。console 零报错。单测 941 → 975。
- **v0.7.6**：功能池最后一项 —— 多账号并行工作区。
  - `lib/workspace.ts`：`Workspace`（路由栈 / 列表 / 快照时间 / 搜索词 / 可见度 / 排序 / 未读 / 置顶）+ `saveWorkspace` / `restoreWorkspace` / `dropWorkspace` / `patchWorkspace` / `hasContent`。全是不可变表操作，不碰 React。13 条单测。
  - `saveWorkspace` 对数组字段逐层复制：`{...ws}` 只拷引用，外面继续 `pins.push()` 会把「历史现场」也改掉（第一版就是这么挂的，测试逮到）。
  - `App.activate`：切走前 `saveWorkspace(liveRef.current)`，切换后 `restoreWorkspace(id)` 恢复；`liveRef` 每次渲染同步一次，避免把七八个 state 塞进 useCallback 依赖。
  - `clientsRef`：按账号缓存 `GitHubClient`，请求缓存挂在实例上，切回来第一屏直接吃缓存（实测每账号列表请求只发 1 次）。
  - `loadSeq`：列表拉取领序号，切账号或连点刷新让旧请求作废，`setRepos` / `setRepoError` / `setLoadingRepos` 全部按序号判断 —— 否则 A 的 6 页回来会覆盖 B 的列表。
  - `wipeWorkspaces()`：锁定保险库与删号都要清客户端实例（里面存着解密后的令牌），锁定路径顺带 `loadSeq += 1` 让在飞请求失败。
  - 实测（390×844，Playwright + 真构建产物，两个 mock 账号）：A 搜 `main` 剩 1 行 → 进个人页 → 从个人页切 B（B 回主界面、列表是 B 的、搜索框为空）→ B 进个人页 → 切回 A（回到 A 的个人页、账号 `@zjkl0330`）→ 返回主界面搜索框仍是 `main`、仍 1 行 → 再切 B 回到 B 的个人页。列表请求 `{a:1,b:1}`。console 零报错。单测 975 → 988。
- **v0.7.7**：多账号不再只是「切换」，一条动作可以同时作用到多个账号。
  - `lib/multi.ts`：`planMultiTasks`（先算每个账号是做还是跳过：已 star / 本来没 star / 已有复刻）+ `defaultSelection` + `toggleSelection` / `toggleAllSelection` + `runMultiTasks`（串行 + `onDone` 逐条回调）+ `summarize`。17 条单测。
  - 串行而不是并发：同一枚令牌连敲 GitHub 会撞二级限流，六七个账号串行也就多花一秒，换来一条能看懂的回执。
  - 跳过规则按动作分开：「已 star 过」「本来就没 star」「已有复刻」。**已有状态的账号在面板里不可勾**（勾上却不执行比不许勾更让人困惑）。
  - `MultiAccountSheet`：勾选框 / 头像 / 账号名 / 状态标签 / 逐条结果。跑起来后那一行立刻从「待执行」变「已完成」，不做转圈等全部跑完。
  - `RepoDetailSheet` 加 `onMultiStar`：多账号时 Star 行改成进面板（只有一个账号时不传，保持点一下直接生效的老手感）；`starTick` 让批量结束后详情页重查一次状态。
  - `ForksSheet` 同理加 `onMultiFork` / `forkTick`；当前账号已复刻时，「打开我的复刻」旁边多一个「让其他账号也复刻」。
  - `backnav`：`SheetName` 加 `multi`，`sheetBackTarget` 加第五个参数 `multiReturn` — 面板可能从详情进来也可能从复刻页进来，返回要各回各的。
  - **修了一个存量 bug**：`activate` 里的归属探测引用了重构时删掉的 `v`（`vaultRef.current`），异常被 `.catch(() => {})` 吞掉，导致首个导入的账号永远「未校验」，`@login`、复刻归属、「你」标记全部退化。发现方式：`tsc --noEmit` 读的是 solution 配置等于空跑，改 `tsc -b` 才暴露。
  - 实测（390×844，Playwright + 真构建产物，两个 mock 账号）：详情页 Star 行提示「2 个账号可同时操作」→ 面板两行都是「将 star 这个仓库」且默认全选 → 执行 → 两行「已完成」、toast「2 个账号已 star」、服务端两个令牌都置为已 star、关面板后详情页变「取消 Star」；复刻页「让其他账号也复刻」→ 面板里 A「已有复刻，不用动」不可勾、B 可选 → 执行 → toast「1 个账号已提交复刻」、只有 B 发了 POST；关面板回到复刻页。请求轨迹 `PUT starred [a] → PUT starred [b] → POST fork [b]`，console 零报错。单测 988 → 1006。
- **v0.7.8**：下载统一到一处，并支持应用内安装。
  - `lib/download.ts`：`DownloadTarget`（apk / asset / archive）+ `mirrorOfUrl`（按 base 前缀最长匹配反查站点，避免 `github.com` 抢走自建站）+ `measureRoutes` / `rankRoutes` / `fastestRoute` + 进度与文件名工具。候选顺序**不在新模块里重排**，直接沿用 `releaseCandidates` / `archiveCandidates` —— 那里的顺序是实测出来的（自建站对 release 资产 302 到 522 等），挪一次等于把坑再踩一遍。
  - `native-download.ts` + `DownloadPlugin.java`：`HttpURLConnection` 流式写 `getExternalFilesDir(DIRECTORY_DOWNLOADS)`，每 200ms 推 `progress` 事件（含瞬时 KB/s）；完成后 `FileProvider` + `ACTION_VIEW` 拉起安装器。`canRequestPackageInstalls()` 为 false 时跳 `ACTION_MANAGE_UNKNOWN_APP_SOURCES` 并回 `needPermission`。
  - **不用 CapacitorHttp 整包返回**：4 MB 一次性进 JS 内存既慢又容易被系统回收；也不用 `getContentLengthLong()`（API 24，本项目 minSdk 23），改成手动解析 `Content-Length`。
  - **应用内只对 `.apk` 开放**：其它附件落在 App 私有目录，文件管理器看不到，选了应用内反而更难找到 —— 此时面板强制「交给浏览器」，设置说明里写清这个边界。
  - `DownloadSheet`：线路表复用 `.multi-row` 骨架；打开即逐条测速（4 条 × 256 KB），结果按 `${kind}:${首个候选 URL}` 缓存 6 小时；应用内失败自动换下一条，最多试三条。
  - `backnav`：`SheetName` 加 `download`，`sheetBackTarget` 加第六个参数 `downloadReturn` —— 面板可能从更新弹层、发行版面板、仓库详情或仓库主页进来，各回各的。
  - 接入点：`UpdateSheet` 主按钮改为打开面板；`ReleasesSheet` 的资产 `<a>` 改成按钮回调；`RepoPage` / `RepoDetailSheet` 的源码 ZIP 走 `onDownloadArchive`（保留旧 `openArchive` 作为调用方未接线时的兜底）。
  - 实测（390×844，Playwright + mock 三条线路）：设置页「下载方式」在、网页版「应用内下载」禁用且说明写「一律交给浏览器」；更新面板 → 面板标题 `ghx v0.7.8 安装包`、副标题带 4.2 MB、三条线路 `2.5 MB/s / 451 KB/s / 17 KB/s`、最快标 gh-proxy；点「用浏览器下载」后 `window.open` 恰好 1 次且拿到的是**最快那条**；关面板回到更新面板。发行版附件 → 标题 `ghx-0.7.8-debug.apk`；源码 ZIP → `ghx-main.zip`、三条线路分别标「codeload 直取 / 经 github 302 / codeload.github.com」、说明改为「完成后可直接打开」。console 零报错，单测 1006 → 1042。
  - APK 校验：指纹 `fd6a8ea4…b2de` 不变、versionCode 708 / versionName 0.7.8、`REQUEST_INSTALL_PACKAGES` 在包内、`file_paths.xml` 含 `external-files-path name="downloads"`、dex 里 `DownloadPlugin` 与 `download/install/cancel` 三个方法都在。
  - **未验证**：沙箱没有 adb / 模拟器 / `/dev/kvm`，真机上「下载 → 安装器 → 覆盖安装」这一段没跑过；JS 与 Java 的字段名做了逐项比对（插件名、方法名、`url` / `fileName` / `expectBytes` / `path`、`progress` 事件、`path` / `bytes` / `ms` / `opened` / `needPermission`、FileProvider authority）全部一致。

- **v0.7.9**：自述里的链接真能点了，正文更黑，列表能翻页。
  - **根因不是样式**：`markdown.ts` 的 `inline()` 第 43 行把 `[文字](地址)` 替换成 `$1`，地址就地丢掉；`Block` 类型里根本没有 link 这种块。所以整篇 README 一个可点链接都没有，跟有没有给 `a` 上色无关。另有一半原因在表格：`renderBlock` 压根没有 `table` 分支，表格直接不渲染。
  - `Span` + `parseInline()`：有序规则表扫描，同位置命中按数组顺序取优先。**刻意不用后行断言** `(?<!…)` —— iOS 16.4 以前不支持，正则会直接抛语法错误，表现为整页白屏。斜体只认 `*`，不认 `_`（`snake_case` 遍地都是）。
  - **块上多挂 `spans` 而不是替换 `text`**：翻译、摘要、缓存全都读 `text`，换字段等于把三条链路重写。另存 `spansFor`（生成 spans 时的纯文本快照），机翻换掉 `text` 后两者不等，渲染侧自动退回纯文本 —— 否则译文里会混进一截原文。
  - `Block` 的 `spans` / `spansFor` 直接展开在每个分支上，**不用 `& Rich` 交叉类型**：交叉会让 TS 丢掉对象字面量的隐式索引签名，`Block` 随即不满足 `translate.ts` 的 `BlockLike`（那里靠 `[key: string]: unknown` 遍历）。
  - `mdlink.ts`：`safeHref`（只放行 http/https/mailto/tel/锚点，`javascript:` 与 `data:` 渲染成纯文字）、`joinPath`（`..` 顶到仓库根就返回空串，不拼出 404 地址）、`resolveHref`（相对路径按**自述所在目录**算，不是仓库根）、`resolveBareHref`（没有仓库上下文的地方用：绝对地址 + 锚点，GitHub 路径照样给 Route）、`isRepoPath`。
  - `toc.ts`：`slugOf` + `anchorIndexOf`。同名标题按 GitHub 规则补 `-1` / `-2`，`#修复-1` 落到第二处。
  - `SpanText`：链接渲染成 `<button class="md-link">` 而不是 `<a href>` —— WebView 里点 `a` 会先走一次真实导航，长按、中键、无障碍焦点都可能把当前页顶掉。
  - **表格单元格改为保留原文**：`splitCells(line)` 不再 `.map(inline)`，改由渲染层 `SpanText` 解析；`blocksToText` / `summarize` 里才清洗。不这么改，表格里的链接与 `代码` 永远没有格式。
  - 字体：浅色主题 `--text` / `--text-2` / `--text-3` / `--text-dim` / `--icon-dim` / `--text-dim-rgb` 统一乘 0.8（`#424a53` → `#353b42`）。**深色主题不动** —— 那里「加深」等于更难看清。
  - `ui/useMore.ts`：首屏仍归 `useLoad`，这个只管后续页。筛选一变就清空（否则新旧筛选的页会混在一起），页码与在途状态放 ref（闭包里的 state 是旧的，连点两次会拉同一页），不满一页即判定到底（镜像站常吞 `Link` 头）。接在 Issue / PR 列表上。
  - 星标：首屏仍拉 3 页，`nextPage` / `allLoaded` 支撑后续加载，去掉 150 硬顶。
  - 实测（390×844，Playwright + mock 一份链接密集的 README，浅/深两套主题）：`.md-link` 13 个、表格 1 张、表格内 `.md-icode` ≥1 且 `.md-link` ≥2；链接 computed color `rgb(9, 105, 218)`、`text-decoration-line: underline`；点第一个链接 `window.open` 打开 `https://x.com/hassanyehiiaa` 且地址完全一致；正文 `max(r,g,b) ≤ 66`。脚本 `scripts/verify-md.py` 可重跑，截图 `docs/screenshots/md-links-079.png`。console 零报错，单测 1042 → 1103。
  - **CI 产物下载**：`GET /repos/{o}/{r}/actions/artifacts/{id}/zip` 必须带令牌，且 302 到 pipelines 的签名地址；浏览器路径拿不到（`redirect: 'manual'` 只能读到不透明响应，`Location` 为空），所以只有一条线路、只能应用内下。`DownloadPlugin` 新增 `headers` 入参，并把 `setInstanceFollowRedirects` 关掉改成手动跟 5 跳 —— **跳转后不再带 Authorization**，签名地址本身不需要，也没理由把令牌交给别的域。产物不是安装包，下完不调安装器，只提示落盘位置。网页端因为 `isNativePlatform()` 为 false，面板直接禁用主按钮并写明「要在 App 里下载」，不装作能下。
  - **仍未验证**：产物这条 UI 分支（运行 → 日志 → 产物 → 下载面板）没在浏览器里实走，要构造 Actions 全链路 mock 才点得进去；原生「带令牌请求 → 302 → 签名地址」也没真机跑过。已做的静态比对：JS 传 `headers`、Java 用 `call.getObject("headers")` 读，字段名一致；`artifactTarget` 的 URL / `auth` 标记 / 文件名 / `installable` 有 7 条单测。

- **v0.8.0**：剪贴板直达 —— 从别处复制一个 GitHub 地址，切回 App 就落在那个页面上。
  - **Android 10+ 禁止后台读剪贴板**，这是系统限制，不是没做。可用的时机只有两个：冷启动（`client` 一就绪）与 `appStateChange` 的 `isActive: true`。所以「在后台读」实际是「回前台那一下读」，设置页的说明里把这点写明了，没有含糊成「实时监听」。
  - **冷启动不要用固定延时**。最初写的是 `setTimeout(1200)` 等启动流程，但解密保险库要多久取决于设备：早了 `client` 还是 null（探测被 `ready` 判定跳过），晚了白等。改成 `useEffect([client])` —— 客户端一就绪就探，天然对齐。
  - `lib/clipboard-link.ts` 全是纯函数：`parseClipRoute`（SSH / 带协议 / 不带协议 / 分享文案夹带 / 中文标点尾巴）、`looksSecret`、`clipFingerprint`、`clipBlockedByRoute`、`parseClipOpen`。37 条单测。
  - **`github.com` 前面必须有 `[^\w.-]` 边界**。少了它，`notgithub.com/a/b` 会被从中间截出 `github.com/a/b` 当成真地址；`gist.github.com` 也靠这条规则挡住（前面是点）。
  - **不接裸 `owner/repo`**。`src/lib`、`docs/api` 这类字符串在代码里到处都是，误判的代价是把人从当前页面硬弹走，比「少认一种写法」糟得多。
  - **指纹而非原文落盘**：djb2 + 长度，只回答「这条是不是刚处理过」。令牌类内容（`ghp_` / `github_pat_` 等）连指纹都不写 —— 没有理由把凭据的存在痕迹留在磁盘上。
  - **三种情况主动放弃跳转**：有弹层开着（会把弹层顶掉）、正在编辑文件或 Gist（会冲掉没保存的输入）、`client` 为空（还没解锁，跳了也没数据）。判断放在 `probeClipboard` 开头，每次触发都重新看当前状态（经 ref 读，不进监听器依赖数组）。
  - 停在同一个页面时只记指纹、不压栈、不弹提示 —— `pushRoute` 虽然会去重，但提示还是会响一下，吵。
  - 插件用官方的 `@capacitor/clipboard`（7.0.4）。**不能改用 `navigator.clipboard.readText()`**：Android WebView 不会给这个页面授 `clipboard-read`，自动调用必然 reject；官方插件在原生侧走 `ClipboardManager`，没有这个问题。
  - 实测（390×844，Playwright + mock，`scripts/verify-clip.py`，9 个断言点）：写 URL 后派发 `visibilitychange` → 顶栏变 `clist-cf`、提示「从剪贴板打开 zjkl0330/clist-cf」；同内容再触发 → 页面不动、无提示；换 issue 链接 → `#12`；换 `tree/main/src/lib` → 代码页 `lib`；换只有用户名的地址 → `@zjkl0330`；令牌内容 → 页面不动、无提示；设置页关掉开关 → 新链接不跳；重新开启 + 清指纹 + 整页重载 → 自动跳到 `esp32-wol`。console 零报错，单测 1110 → 1150。
  - **仍未验证**：真机上 `appStateChange` 的触发时机（Android 12+ 读剪贴板会弹系统的「已粘贴」提示，属于系统行为，App 无法抑制）。Web 端验证的是同一段逻辑的等价事件路径，不是 Android 的 `onResume`。

- **v0.8.1**：无令牌也能看热门。
  - 表因有两层。架构层：没导入令牌时 `client` 就是 `null`，`HotPage.load` 第一句 `if (!client) { setRepos([]); return }`，页面停在空态。协议层更隐蔽 —— `request()` 无论有没有令牌都写 `Authorization: Bearer ${this.token}`，空令牌拼出来是 `Bearer `（后面什么都没有），GitHub 认它是坏凭据并回 **401 Bad credentials**，而不是按匿名请求处理。两条都修掉才算真的能用。
  - `GitHubClient` 现在把 `token.trim()` 后存，空串即 `anonymous`；鉴权头集中到 `authHeaders()`，空令牌返回 `{}`。`rawText` 与 `request` 共用这一处，避免两边再次走偏。
  - App 里另建一个 `guestClient`（空令牌、默认 `api.github.com`），只在 `client === null` 时喂给热门页；不复用同一个实例是为了让缓存与配额互不污染。
  - 游客只读：star 按钮直接 `display:none`（留着点一次报一次错），页面顶部写明「游客模式」。匿名搜索配额只有 10 次/分钟，所以**预取另外两个时间段必须关掉**，否则点两下就限流。
  - 缓存按 `GUEST_ID = 'anon'` 单独存一份，登录后不会把游客那份当成账号快照，退出登录也不会被按账号清掉又在同一秒重建。
  - 实测（390×844，Playwright + **不 mock 任何请求**，`scripts/verify-guest.py`）：无令牌直接进主界面 → 点热门 → 30 行真实仓库、副标题「刚刚更新」、游客提示在、可见 star 按钮 0 个、抓到的请求头全部没有 `Authorization`；切 TypeScript 仍然 30 行。单测 1150 → 1153。
  - **仍未验证**：真机匿名配额下的实际可用次数（网页端 10 次/分钟是同一个池，切换时间段 + 语言很容易打满）。

- **v0.8.2**：底栏改成高透液态玻璃。
  - **「不透」的两个真因都不是 alpha**。一是 tint 用了页面底色（`24,29,36`），叠在 `#0D1117` 上合成 `rgb(17,21,28)`，对比度 1.03:1 —— 人眼判定「这里没有东西」，降到 0.05 也一样；必须掺白。二是 `.glass-backdrop` 的压暗写到了 `rgba(1,4,9,0.5)`，它铺在正文与底栏之间，把滚过的文字压成黑，玻璃再薄也只能透出黑。压暗降到 0.1、tint 换白色 0.075 之后才有真正的穿透。
  - 量化口径：同一位置滚动到 620px 与 980px，取胶囊内部（避开图标与药丸）的像素均值，真实玻璃差约 2.5 级；把底栏临时改成不透明 `#000` 后两次完全相同。这条对照写在 `scripts/verify-glass.py` 的同源诊断里，是判断「到底透没透」的唯一可靠办法 —— 肉眼看整屏缩略图会误判成实心块。
  - **渐变淡出不能靠底栏自己**。`backdrop-filter` 的边界是硬边，只给 `.tabbar` 加模糊，文字滚到上缘会从「完全清晰」跳到「完全模糊」。做法是在 `.tabbar` 与正文之间那层 `.glass-backdrop` 上也加模糊，并用 `mask-image: linear-gradient(to top, #000 0 44%, transparent 72%)` 让模糊从底栏内部往上渐隐；44% 是 `58/132`，正好等于底栏高度，再高就会把底栏上方的内容提前糊掉。
  - `--glass-rim` 从 conic 整圈镜面环改成「从上往下淡出」的线性渐变，配合原来的 1px mask 后只剩上缘一条会化没的高光。整圈环在小尺寸下读起来就是分割线，与「液态玻璃」相抵。
  - 底色改成 `linear-gradient`（上缘 22% 浓度 → 下缘 100%），内容进入时先碰到几乎没有底色的区域。顶部不能给 0：完全为 0 时玻璃上缘消失，只剩一片悬空模糊。
  - 三档统一进 10–16px：clear 10 / normal 12 / thick 16。超过 16px 时 3σ 已大于栏高，14px 正文被平均成纯色。
  - 图标用 `filter: drop-shadow(...)` 而不是把 text-shadow 套在按钮上 —— 后者对 SVG 无效；浅色主题不加，深色图标配白影只会让边缘发毛。
  - 实测（390×844，Playwright + mock，`scripts/verify-glass.py`）：浅/深 × 胶囊/通栏 × 三档共 7 组，每组断言底色是渐变、blur 在 10–16、`borderTopWidth=0px`、文字阴影非 none；浅色底栏像素 σ=28.8、深色 37.7（纯色板接近 0）。截图 `docs/screenshots/glass-*-082.png`。
  - **仍未验证**：真机 GPU 下的折射观感。xvfb 是软件合成，`backdrop-filter` 的采样偏弱，整屏缩略图里底栏比真机更像实心块；放大到 2× 才能看清背后的字。
  - 老 WebView 的降级路径同步改了：`@supports not (backdrop-filter)` 里补的是实色 `border`，因为基础样式已经没有边框，只写 `border-color` 不会画出线。

- **v0.8.3**：下载线路扩容 + 官方降档 + 仓库行安装包标记。
  - **候选从 3 条到 6 条**。`KNOWN_RELEASE_PROXIES` 原来只有 gh-proxy.com / ghfast.top；实测 2026-11-20 对 v0.8.2 的 APK 做 HEAD，ghproxy.imciel.com（1.07s）、gh-proxy.com（2.33s）、ghfast.top（3.28s）、ghproxy.net（3.46s）都是 `200` 且 `content-length: 4392600`（与发布包逐字节一致），四条都能用。上限 `slice(0,4)` → `slice(0,6)`。**gitproxy.click 不能进表**：它回 `200` 但只有 195 字节的错误页，长度是唯一能识破它的信号。
  - **官方直连不能靠测速排序**。`probeMirror` 只拉 256 KB，测的是建连与首包，官方直连在这段常年第一；真正的差别在几百 KB 之后的吞吐衰减，探针看不见。改法：`DownloadRoute.official`（按 base 域名判定，不按 label —— 同一条线路在 `OFFICIAL_MIRROR` 里叫「官方直连」、在 `mirrorOfUrl` 里叫「GitHub 官方」），`rankRoutes` 先比档位再比 kbps。`releaseCandidates` 里当前镜像若是官方则不重复占位，官方固定最后一条。
  - **面板渲染顺序要注意测速是流式的**。`entries` 一条条回来，若直接 `ranked.map`，列表会从六行缩到两行。现在的 `order` 是「已测的（按档位/速度）+ 未测的（原顺序）」，行数恒等于候选数。
  - **仓库行的 APK/EXE 标记**：列表接口不含发行版资产，只能逐仓库查 `/releases?per_page=10`。约束是「只查当前列表、`probedRef` 防重复、结果按 `tokenId + full_name` 存 24 小时、并发 3、游客不查」。游客必须跳过 —— 匿名 60 次/小时，一页 25 个仓库就把配额吃光，热门与搜索会跟着挂。私有仓库不进这个流程（`/releases` 对无权仓库直接 404，不影响其它行）。
  - 实测（`scripts/verify-dl.py`，mock 24 个仓库）：3 行 APK、2 行 EXE、24 次 `/releases`；徽标 DOM 顺序是 `row-name → badge → badge pkg apk`；线路表 6 条且官方垫底；测速后第一条仍是代理。单测 1176 → 1181（新增 `rel-badge` 23 条，`download`/`mirrors` 各补档位断言）。

- **v0.8.4**：仓库徽标改为 GraphQL 批量，一页 25 个仓库只发 1 次请求。
  - **为什么必须改**。v0.8.3 是逐仓库 `/releases`，一页 25 个就是 25 次；REST 的 `core` 额度是 5000/小时，翻二十页归零，期间任何别的功能都会 403。这不是「可以接受」的量级。
  - **GraphQL 与 REST 是两个独立配额池**。`GET /rate_limit` 的 `resources` 里 `core` 与 `graphql` 各自 5000，实测 core 已用 33 时 graphql 仍是 0，互不扣减。所以批量这条链路现在完全不占 REST 额度 —— 这是比「25 次变 1 次」更强的论据，别只记次数。
  - 实测 2026-11-20：把 N 个 `repository(owner:, name:)` 用别名并进一次 POST `/graphql`，25 个别名 **HTTP 200、0.77s、query cost 仍是 1 点**（`rateLimit { cost }` 查的）。单个别名出错时该别名回 `null`，`errors[].path[0]` 标明是哪个，其余别名照常返回 —— 这是能用批量的前提。
  - CORS 也通：`OPTIONS https://api.github.com/graphql` → `204` + `access-control-allow-origin: *`，`allow-headers` 含 `Authorization, Content-Type`，所以 WebView 里直接 fetch 即可，不需要原生旁路。
  - **`NOT_FOUND` 与其它错误的处理必须分开**。仓库不存在/无权限是确定结论，缓存空数组（否则每次进列表都重问）；`FORBIDDEN`、`RATE_LIMITED` 是暂时的，算「没问到」，不写缓存，交给逐条路径重试。混为一谈会把一次抖动记成 24 小时的「没有安装包」。
  - **`graphqlUrl` 只在 `baseUrl === https://api.github.com` 时非空**。自建镜像与 GHES 没有同构的 `/graphql`，拼过去只会 404；返回 `null` 让整批走原来的逐条路径，别试图嗅探。
  - 结构归一成 REST 那份 `{ draft, assets }` 再交给同一个 `badgesOfReleases`，两套路径的判定规则只有一份，不会漂移。
  - 实测（`scripts/verify-batch.py`，mock 24 个仓库、拦真实请求计数）：GraphQL 正常 → `/graphql` **1 次**、`/releases` **0 次**、徽标 3 APK / 2 EXE；GraphQL 回 500 → `/graphql` 1 次 + `/releases` **24 次**回落、徽标仍是 3/2（降级不能变成没有）。单测 1181 → 1210（`graphql` 23 条 + `api` 的 `graphql()` 6 条）。
  - **仍未验证**：fine-grained 令牌只授 `metadata: read` 时 `releases` 字段的行为（可能回空 nodes，被判成「没有包」）。REST 路径有同样的权限前提，这一版没有额外劣化，但也没实测。

- **v0.8.5**：复制仓库地址在华为上冒红字。
  - **根因是「写剪贴板没走原生」**。`RepoDetailSheet` 里那一行直连 `navigator.clipboard.writeText`，没兜底也没 `try`。华为 EMUI 的 WebView 把这个接口整个裁掉，于是抛 `Cannot read properties of undefined (reading 'writeText')`，被 `run()` 的 catch 接住塞进 `setError`，`.errline` 用的是 `var(--red)` —— 用户看到的那串红字就是这个。
  - **补 try/catch 不算修好**。只吞掉错误，地址还是复制不出来。真正的解是接上 `@capacitor/clipboard`：依赖早就装了、`capacitor.plugins.json` 里也注册了、读剪贴板（`Clipboard.read`）一直在用它，唯独写走的是 web API。
  - **判断必须在取值之前**。老内核里 `navigator.clipboard` 是 `undefined`，`api && typeof api.writeText === 'function'` 这样写才安全；而且访问 `navigator.clipboard` 这个 getter 本身在某些内核会抛，取值也要包在 try 里。
  - 三条通道顺序：原生 → `navigator.clipboard` → `execCommand`。`execCommand` 路径里 `focus()` 不能省，华为 WebView 上不 focus 时选区是空的，会「复制成功但内容是空串」。
  - **兜底块的位置要贴按钮**。第一版把它渲染在弹层顶部（errline 旁边），截图一看：按钮在列表中部，点完根本看不到那块。现在插在「复制仓库地址」这一行下面，当 `.acts` 里的一整行做，接上分割线。
  - 实测（`scripts/verify-copy.py`，390×844，mock，xvfb）：①正常内核复制成功、剪贴板精确等于 `https://github.com/zjkl0330/clist-cf`、红字 0 行；②把 `navigator.clipboard` 用 `defineProperty` 置成 `undefined` 模拟华为 → 走 `execCommand` 仍复制成功、红字 0 行；③再让 `document.execCommand` 返回 false → 出现可长按兜底块、提示是中文、红字仍是 0 行；④在同一环境里跑旧写法，复现出 `Cannot read properties of undefined (reading 'writeText')` —— 这条是根因证据，不是猜测。截图 `docs/screenshots/copy-085-*.png`。
  - 单测 1210 → 1218（`clipboard.test.ts` 8 条，测的是 `copyWithDeps` 的通道选择与错误聚合，注入 fake，不碰真实插件）。
  - **仍未验证**：真机华为上的实际表现。沙箱只能模拟「接口不存在」，模拟不出它其余的内核怪癖；但原生通道不经过 WebView，理论上不受影响。

- **v0.8.6**：长简介（尤其机翻后的中文）在华为上顶出屏幕。
  - **根因还是「别指望老内核认 flex 的 min-width: 0」**。`.row-desc` 是 flex，`.desc-text` 靠 `min-width: 0` 收缩；标准内核正常，华为的 WebView 不认，`white-space: nowrap` 且没有空格的中文按 max-content 排开，整行被顶宽。实测对照：旧写法在同一注入条件下 `.row` 被撑到 **2018px**，屏宽 390。
  - **改法是「不依赖 flex 收缩」，不是再加一条 min-width**。`.row-desc` 改 `display: block` + `overflow: hidden` + `text-overflow: ellipsis`，`.desc-text` 同样是块级裁剪 —— 块级宽度只由父级决定，这是 CSS 里最老的行为，老内核算不错。纯文本调用方（个人页、工作流路径）直接往 `.row-desc` 里塞文字，所以裁剪规则在两处各写一份。
  - **「译」标必须脱离文本流**。原来靠 flex 分栏，现在 `.tr-mark` 绝对定位到 `right: 0`；有标记时给 `.desc-text` 加 `padding-right: 26px`（类名 `with-mark`，由 JSX 按有无译文决定），省略号正好停在标记左边，不需要给标记加背景去遮文字。
  - **`.row-hit` 加 `overflow: hidden` 是兜底**，不是主修法。它会把「算宽了」的结果裁在行里；但只有兜底、没有块级裁剪时，文本是被硬切掉而不是显示省略号，所以两条都要。
  - 副作用：`UserPage` 的仓库简介原来是可折行的（那边没套 `.desc-text`，`white-space` 继承 normal），现在统一成单行省略。一致，且不会再撑宽，接受。
  - 实测（`scripts/verify-overflow.py`，390×844，mock 3 个仓库 = 长中文 + 80 字符仓库名 + 长英文，Edge 翻译端点 mock 成长中文以便真的出现「译」标）：A 三页（仓库/星标/热门）文档 390/390、3 行全在屏内、3 行都出现省略、译标 1 个；B 注入 `min-width: auto`（模拟老内核不收缩）仍不溢出；C 旧 flex 写法在同样注入下 3 行被撑到 2018px —— 证明 B 的通过不是假阳性。截图 `docs/screenshots/overflow-085-*.png`。
  - **仍未验证**：真机华为。沙箱只能模拟「min-width 不生效」这一条，模拟不出它其它内核怪癖。

- **v0.8.7**：界面字体可选，默认内置 OPPO Sans 4.0。
  - **授权决定实现方式，不是「顺手加个字体」**。`OPPO Sans Fonts License Agreement` 原文（`licenses/OPPO Sans 4.0.txt`）：grant 的是 "use, copy, merge, embed, bundle, redistribute and/or sell **unmodified copies** of OPPO Sans Fonts with any software"，条件两条 ——「软件内要有显著声明」「不得对字体或任何组成部分做修改」。所以：①随包打包**合法**；②**子集化违法条款**（删字符就是修改）；③必须写明用了它。设置页那句版权说明不是装饰，是许可条件。
  - **体积就是代价，别偷偷瘦身**。官方 OPPO Sans 4.0 Regular 单个字重 `22,741,096` 字节，cmap 29197 字（GB2312 6763 字全覆盖，实测缺字 0）。APK 从 4.4 MB → **20.3 MB**（`21,243,324` 字节）。想瘦到 9 MB 只能转 woff2 或子集化，前者是灰色地带、后者明确违规，所以选了最笨但站得住的那个。
  - **只声明 400 一档**。`@font-face { font-weight: 400 }`，标题要 600 时由浏览器合成加粗；声明成 `100 900` 反而不会合成，粗体看起来没区别，还多骗自己一句「有 Bold」。
  - **`font-display: swap` 是必须的**。22 MB 字体解析要时间，`block` 会让首屏白字等字体。
  - **切换只改 `--font-ui` 一个变量**，字号行高一个字不动 —— 否则切换瞬间整页重排、滚动位置跟着跳。
  - 首屏一致性和主题、外观同一套路：`index.html` 内联脚本读 `ghx.font` 打 `data-font`，React 挂载后 `applyFont` 只做对齐。白名单在两处，改一处要改两处。
  - 实测（`scripts/verify-font.py`，390×844，mock）：字体文件 21.7 MB、本地请求 29 ms；同一串「设置字体仓库提交 Issue」在 OPPO Sans 下 **330.56px**、系统字体 **343.66px**（差 13px，证明字形真的换了，不是「显示已生效但没换」）；切系统字体后 `data-font=system` 且 `body` 字体族里不再有 OPPO Sans；刷新后保持；切回后恢复。截图 `docs/screenshots/font-086-*.png`。单测 1218 → 1227（`font.test.ts` 9 条）。
  - **踩过的坑**：第一版用 `canvas.measureText` 量宽度，两种字体都返回 106.68px —— canvas 的 `font` 简写在无头环境里静默回退，量的是同一个 fallback。改成真实 DOM（隐藏 div + `getBoundingClientRect`）才量出差异。以后测字体一律用 DOM。
  - **仍未验证**：真机 WebView 解析 22 MB 字体的耗时与内存占用。低端机可能要几百毫秒并多吃几十 MB 内存，这一版没有实测数据。

- **v0.8.8**：熄屏 / 切后台不再中断下载 + 下载记录。
  - **断的原因有三个，修一个不够**。①下载线程原来是 `DownloadPlugin` 的成员，Plugin 跟 Activity 一起销毁 —— `handleOnDestroy` 里 `cancelled = true` 加 `disconnect()`，熄屏被回收就断；②就算线程活着，熄屏后 CPU 进 suspend，`setReadTimeout(30000)` 一到就抛；③WiFi 射频在熄屏后休眠，包收不到。三条分别对应：进程级单例、`PARTIAL_WAKE_LOCK`、`WifiLock`。
  - **Android 12+ 还有第四刀：Cached Apps Freezer**。进程退到后台进 cached 状态十来秒后被整组冻结，CPU 时间归零，**wake lock 拦不住**。唯一可靠解法是前台服务。所以 `DownloadService` 不是「顺便加个通知」，是这套改动里唯一能对付冻结的那一环；它不下载，只 `startForeground` 然后等结束 `stopSelf`。
  - **两把锁都要带超时**：`wake.acquire(30 分钟)`、`setReferenceCounted(false)`。异常路径没走到 `release` 时，不能让手机 CPU 一直醒着。
  - **`handleOnDestroy` 只解绑监听、不取消下载**。这是「熄屏断开」的直接成因，`scripts/check-download-native.py` 里拿正则盯着它，别哪天又被人加回去。
  - **回来要能对账**：页面重建后原来的 Promise 没了，`status()` 给出 `{running, hasResult, bytes, total, kbps, fileName, path, error}`。DownloadSheet 挂载时问一次：同一个文件就接着显示进度，别的文件就明说「另一个文件在下」，不要让人重复点。
  - **记录不能只靠 JS 写**。下载可能在「界面已经没了」的时候结束（用户退了 App、WebView 被回收）。原生完成时把结果落一份到 SharedPreferences（`ghx_dl/pending`），谁先来谁取走，**取走即清空**，所以同一个结果不会被记两次。
  - **记录去重键是 `repo|kind|name`**。同一个包重下十次只留一条（最新那次），列表才有用。`kind` 参与去重是必要的 —— 同一个 `x.zip` 可能既是发行版附件又是源码包。
  - **取消不留记录**：那是用户自己按的，不需要事后解释。原生侧 `if (!cancelled) persist(...)`。
  - 实测：`scripts/check-download-native.py` 20 条静态断言全过（4 个权限、service 的 `dataSync` 类型、两把锁与超时、onDestroy 不取消、APK 里真有这两个类）；`scripts/verify-dlhistory.py` 四段过（入口条数、三条记录与状态点、点击跳回仓库、清空后 localStorage 键删除）。截图 `docs/screenshots/dlh-088-*.png`。单测 1227 → 1253（`dl-history.test.ts` 26 条）。
  - **仍未验证**：真机上的熄屏行为。沙箱里没有 Android 运行时，WakeLock / WifiLock / 前台服务 / 冻结策略全都验不了 —— 只能证明「接上了」，不能证明「在这台手机上一定不断」。装到华为上如果还断，先看通知栏有没有那条下载通知：没有就说明前台服务被系统拒了。

- **v0.8.9**：测速改并发 + 结果按自然日持久化（一天只测一次）。
  - **串行是那 48 秒的元凶，不是「网络慢」**。`measureRoutes` 原来一条测完再测下一条，单条超时 8 秒 —— 六条线路里只要挂两条，用户就得盯着「测速中 4/6」干等十几秒，全挂是 48 秒。候选是**不同站点**，不是同一条链路的分片，前 256 KB 的带宽争抢可以忽略，所以按 3 条一批并发：总耗时从 `sum` 变成 `sum(max(每批))`。
  - **超时跟着一起收**。`PROBE_TIMEOUT` 8s → 6s。串行时代 8 秒是为了给「建连 + 首包」留余量；并发之后最坏也就两轮，6 秒够，而且真慢到 6 秒还没吐完 256 KB 的线路本来就不该排第一。
  - **缓存维度从「文件」改成「站点」**，这是流量省下来的关键。以前 `speedKey` 带 url，下 A 包测一轮、下 B 包再测一轮，而候选线路压根是同一批代理。现在 `SpeedBoard` 是 `base → sample` 的映射，所有包共用一份 —— 实测换仓库换包，新增请求 **0** 条。
  - **「每天一次」按自然日判，不是滚动 24 小时**。`boardFresh` 比较 `dayKeyOf(at)` 与 `dayKeyOf(now)`。用滚动窗口会出现「早上八点开 App，因为距上次才 20 小时又白测一轮」，与用户说的「每天」不符。时间被往回拨（`at > now`）一律当过期，宁可多测。
  - **只补缺的**。`routesWithoutSample` 让自动测速跳过已有样本的线路 —— 用户新加一个自定义站，不该把另外五条再拉一遍。
  - **`concurrency: 1` 必须还能用**。几条依赖 `now()` 递增来算 kbps 的测试，并发下时钟会交错，统一显式传 1，语义才稳。
  - **下载面板按 `kind:fileName` 重挂**（App 里的 `key`）。以前在同一个位置换包，React 复用组件实例 —— 上一个包的 `entries`、进度、错误会留在界面上，测速也不会按新包的线路重来。
  - 实测（`scripts/verify-speed.py`，390×844，mock 六条线路各自不同延迟：120/200/300/400/500/900 ms，用 `add_init_script` 包 `window.fetch` 记录每条开始/结束）：峰值 **3 并发**、实测 **1201 ms**（串行 2420 ms / 三并发理论 1200 ms）；关掉重开 **0** 条新请求且六行都有速度；换仓库换包 **0** 条；手动重测 +6；把看板 `at` 改成昨天后 reload 自动重测。单测 1253 → **1262**。
  - **仍未验证**：真机移动网络下并发 3 条会不会互相抢带宽到「名次失真」。沙箱里用的是固定延迟，测不出射频层的争抢；如果真机上出现「同一个站每次排名差很多」，把 `PROBE_CONCURRENCY` 调回 2 即可。

- **v0.9.0**：自建加速站「消失」与更新只提示正式版。
  - **用户报「我的自建站呢」，它其实没坏**。实测对 v0.8.9 的 APK 发 `Range` 请求，回 `206` + `content-range: 0-1023/21253906`（与发布包一致）+ `ACAO: *`，拉 3 MB 用 3.9 s，源码 ZIP 直接 `200`。消失的原因在 `releaseCandidates` 只把「当前镜像」放进候选：`mirrorAuto` 默认开着，启动后自动选最快会把当前镜像切成公共代理，自建站于是整行不见。
  - 改法：自建站**常驻**候选表（跟在选中站后面，设置页改过地址会跟着走），展示时钉在第 2 位、速度照实显示 —— 不插队到第一，否则就是在替用户判断「哪个快」。源码 ZIP 候选同样保留它。
  - **官方直连整组沉底**。原来只把官方排在「成功组」末尾，代理一失败官方就跳到第一行，看起来像在推荐官方线路。现在 `rankRoutes` 先分档（代理 0 / 官方 1）再比速度，官方只在代理全挂时被选中。
  - **更新只认正式版**：`prerelease` 一律不提示；`/releases/latest` 返回 404（还没有正式版）也按「已是最新」处理，不再弹错。设置里新增「更新提示」开关，关掉后启动不再请求 `/releases/latest`，横幅消失，手动检查照常。
  - CI 发布的 release 一律 `prerelease: true` —— 开发中的包不该占用 `latest`、也不该在别人手机里催升级。想转正式版去 GitHub 页面取消勾选即可。
  - 实测：`verify-selfmirror.py`（7 行、自建站第 2、官方末位、无溢出、重开不掉）、`verify-update.py`（正式版提示、关开关后 0 次请求、预发布/404 都不报错）。单测 1262 → 1274。

- **v0.9.1**：应用内下载改 4 路分片并行。
  - 此前是**一条连接从头拉到尾**：`HttpURLConnection` + 64 KB 缓冲循环，连 `Range` 头都没发过。
  - 先发 **2 字节探针**（`Range: bytes=0-1`），只有拿回 `206` 且 `Content-Range` 带总长才切片；各片用 `FileChannel.write(buf, pos)` 定位写入（不移动游标，所以不用锁），收尾校验总字节数。
  - **三个坑**：①线路无视 `Range` 回 200 → 各片写全文互相覆盖，出花文件；②302 到签名地址丢 `Range` → 每片都拿全文，所以每一跳都要重设；③中间层 gzip → 分段偏移按压缩字节算、写入按解压字节算，全错位，必须显式 `Accept-Encoding: identity`。
  - **并发上限 4**（v1.1.2 起按用户要求放宽到 32，见该版本条目）：当时实测 8 路被 CDN 限流，比单路还慢 8 倍。分片失败删半截改走单连接；已下过大半就不再重来；单片偶发失败重试一次；取消掐断所有在途连接。
  - 设置里加「分片下载」（4 路 / 单线程），默认开，只作用于应用内下载，进度右侧显示实时路数。
  - **纯逻辑抽出来就能在没有模拟器的情况下真测**：`ChunkedFetch` / `ChunkPlan` 不 import 任何 `android.*`，`scripts/test-chunked.sh` 在普通 JVM 上起本地 HTTP 服务造五种线路，33 条断言（含 md5 与服务器侧并发峰值）。真线路下整包与单连接**逐字节一致**。
  - 实测（自建站真下 20.3 MB）：4 路 11.2 s / 单连 10.8 s，**没有变快** —— 沙箱到 CF 的出口带宽本身打满了。分片只在「单连接被窗口/丢包压住」时有效。单测 1274 → 1279，静态检查 20 → 37 条。

- **v0.9.2**：通知栏实时显示下载进度。
  - **根因不是「没做通知」**：`targetSdk` 早就 35，但 manifest 里**从来没声明 `POST_NOTIFICATIONS`**。Android 13 起缺这条声明，系统把通知直接丢弃；前台服务照跑、下载照走 —— 表现就是「进度只在应用里看得见，消息栏空白」。
  - **第二个老 bug**：`finishWith` 先 `notify(完成通知)` 再 `stopForeground(REMOVE)`，而 `REMOVE` 按**同一个 NOTIF_ID** 把刚发的通知一并删掉。所以即使有权限，下完一个包通知栏也是瞬间变空。改成先 `DETACH` 再 `notify`。
  - 通知内容：文件名（截断但保留 `.apk`）、`已下 / 总量`、速度、剩余时间、几路并行、百分比，600 ms 一帧；完成后点通知直接进安装器，另有「安装」按钮；失败显示「下载中断 + 原因」。
  - 取消按钮走 `BroadcastReceiver` 当场掐断，不用先开界面；取消与失败分开，不再把用户主动取消显示成「下载失败」。
  - `FOREGROUND_SERVICE_IMMEDIATE`：Android 12+ 前台服务通知默认被压 10 秒再显示，不给这个标志开头一段进度看不见。
  - 下载发起那一刻申请一次通知权限；拒绝不影响下载，设置页能查到状态并一键跳系统设置。
  - 格式化逻辑抽成 `NotifText`（纯 Java），`NotifTest` 39 条真跑：除零、99.6% 不能说 100%、扩展名不能被截掉、极慢封顶 24 小时。静态检查 37 → 56 条。单测 1279。
  - **仍未验证**：真机上通知长什么样、EMUI 会不会折叠成一行。沙箱没有设备。

- **v0.9.3**：归档仓库在列表里找得到。
  - **根因**：`App.tsx` 把 `includeArchived` 写死成 `false`，界面上又没有对应档位 —— 归档一个仓库就等于把它弄丢了，想取消归档只能去 GitHub 网页。
  - 新增第四档「归档 N」，**只在真有归档仓库时出现**（绝大多数账号看不到变化）。归档档里能搜索、能批量操作。
  - **顺手修数字不自洽**：`countBy` 的公开/私有原来把归档算进去，于是「公开 2 + 私有 1」和「全部 2」对不上 —— 第一反应就是仓库丢了。现在公开 + 私有 = 全部，都不含归档；头像旁仍显示含归档的真实总数。
  - 看板的「N 已归档」可点，直接跳归档档。
  - 详情页文案方向反了：已归档时副标题还写「归档后仓库只读」（读起来像正要归档），改成「恢复后可继续提交、开 Issue」。
  - `verify-archived.py` 九段，含完整闭环：详情里归档 →「全部」4 变 3 → 归档档涨到 3 → 里面找得到 → 入口变「取消归档」。单测 1279 → 1285。

- **v0.9.4**：热门页顶部插入「APK 商店」横滑区（komi-store 精选目录）。
  - **数据不是 GitHub API**：komi-store（原 GitHub Store）把每天轮换的安卓应用精选目录缓存在公开仓库 `komi-store/komi-store-backend-data` 的 `cached-data/feed/android.json`（2026-11-21 核实 150 条，`latestReleaseTag` / `hasInstallersAndroid` 全有值）。静态 JSON、免令牌、不占 api 配额，游客也能看 —— 与热门页「公开数据匿名可看」定位一致。
  - **线路候选**：自建站队首（实测 200 且会顺手把 feed 里的 `avatars.githubusercontent.com` 改写成镜像域名，头像白捡一层加速）→ 官方 raw → gh-proxy 系，保序去重；一条线路超时 8s 收敛 null 换下一条，绝不全断。**全部失败时回退未过期缓存**（3 天内可用），而不是整块消失。
  - **编排（v0.9.5 已重排）**：入口在热门页标题栏（包裹图标，feed 可用才显示），内容收进**全屏弹层** —— 网格 + 名称/简介过滤 + 点应用进仓库详情（v1.1.1 改单列清单）。第一版把横滑卡插在筛选区与榜单之间，喧宾夺主，用户否了。
  - **头像坑**：`<img>` 等待响应期间不触发 onerror（RULES 记过），挂起也按失败算 —— 8 秒没加载出来就换首字母，不让空白方块挂首页。
  - komi-store 的时间是 `2026-11-20 14:36:03+00`（空格 + 双位时区），不是 ISO：`normalizeTs` 补全后再 `Date.parse`，垃圾输入一律 null。
  - `verify-apkstore.py` 八段（mock feed）+ 真实 feed 复验（12 张卡、首字母兜底全对）+ 挂起头像回退实测。单测 1285 → 1314。
  - **边界**：真机未验；komi-store 目录是第三方维护的精选（非官方 trending），若上游改版/仓库消失，入口会静默隐藏，不影响榜单。

- **v0.9.5**：APK 商店重排 —— 页内横滑卡撤掉，收进标题栏入口 + 全屏弹层。
- **v0.9.6**：翻译链接三连修复 —— 参考式链接支持（原文视图 + 定义行剔除）、机翻保链接（⟦⟧ 占位符方案，`translateBlocks` 加 guard 钩子）、GitHub 链接映射 App 内路由（不再跳系统浏览器）。`verify-trlink.py` 五段。
- **v0.9.7**：商店图标复活 + 平台归属 —— 用户反馈「图标怎么变成 ls 字母了」「它是 EXE 的还是 macOS 的还是安卓的」。
  - **图标根因是个渲染死锁**：v0.9.5 的 `ShopAvatar` 把 `<img>` 的渲染条件写成 `ok` 为真才挂载，而 `ok` 只在 `onLoad` 里置真 —— **img 不挂载就永远不会触发 onLoad**，头像从头到尾没被加载过，全部走首字母兜底。教训：`<img>` 的失败兜底要按「候选线路逐个换」来写，不能按「加载成功才显示」来写。
  - **头像多线路**（`avatarSources`）：原图队首 → avatars.githubusercontent.com 判定时按 url 风格公共代理逐个改写垫后（2026-11-21 实测 gh-proxy.com 代理头像 200、ghfast/ghproxy.net 403、imciel 404）→ 全阵亡才首字母。每条线路 6s 超时；原图已被自建站改写成镜像域名时直接单线返回，不二次包壳。
  - **平台归属**（`apkPlatforms`）：feed 的 `hasInstallersAndroid/Windows/Macos/Linux` 四布尔 + `platformReleases` 键兜底，全缺按 android feed 本来面目兜 `['android']`；落盘缓存往返认解析后的 `platforms` 字段。卡片带平台小标，弹层加平台筛选 tabs（全部/安卓/Win/macOS/Linux 带计数），与名称/简介过滤可叠加。2026-11-21 真实 feed 分布：安卓 150 / Win 60 / macOS 57 / Linux 66。
  - `verify-apkstore.py` 扩成十段：头像原图线路掐死后 gh-proxy 线路接管（10/10 出 `<img>` 无首字母）、平台 tabs 计数与切换、平台+关键词叠加过滤。单测 1345 → 1352。

- **v0.9.8**：返回键一下就退 —— 用户反馈「部分地方点一下就能返回上一级，你这全部都要点两下」。
  - **根因是焦点残留吃掉第一次返回**：`applyBack` 见到 `activeElement` 是输入框就只 blur —— 这是给「键盘开着先收键盘」设计的，但 WebView 里键盘收起后输入框焦点经常残留（点过搜索框之后再点别处，焦点还在），于是每次返回都被白吃一下，感觉处处要点两下；没碰过输入框的层级自然点一下就退，观感就是「不区分」。
  - **修复**：`softKeyboardOpen(vh, innerHeight)`（阈值 120px）用视口高度差确认键盘**真的开着**才只收键盘；焦点残留时收掉焦点 + 这次返回继续往下走，一下就是一层。视觉视口取不到时（web）按键盘没开处理。
  - 各层语义不变：弹层一下收、路由栈一下退、非首页页签根层返回回首页页签、根层连按两次退出、批量执行中返回仍拦截。
  - `verify-backkey.py` 五段（焦点残留一下收弹层、模拟键盘开着第一下只收键盘、商店详情弹层/路由栈单按语义、根层 home 语义）。单测 1352 → 1356。

  - **为什么改**：v0.9.4 把商店横滑区插在筛选区和榜单之间，三张大卡占掉半屏，榜单被挤得看不见 —— 用户原话「丑成这个屌样了，入口放在这里不尴尬吗」。热门页的本职是看榜单，商店不该抢屏。
  - **现在的编排**：标题栏（刷新按钮左侧）一个包裹图标入口；点开是全屏弹层（`ApkStoreSheet`，新弹层类型 `apkstore`，返回键直接收起）：头部来源 + rotation 日期 + 总数，过滤框按名称/简介即时过滤，**单列清单**（头像 / 名称+版本 tag / 星数语言+平台标 / 两行简介 / 箭头；v1.1.1 起两列改单列，390 下两列会把简介压成碎字），点应用收弹层、进现有仓库详情。
  - feed 拉不到时入口整个不出现，热门页无痕；单测净 +1（backnav 补 `apkstore` 层级）。`verify-apkstore.py` 九段重写（含「页内无内嵌区块」「feed 404 入口隐藏」「返回键收弹层」）。
  - 上一版的横滑卡样式（`.store-*`）已从 `theme.css` 删除，换成弹层网格（`.shop-*`）。

- **v0.9.9**：商店扩容 + 图标/翻译三连修复 —— 用户反馈「就 150 个应用」「这翻译是什么鬼」「图标又是字母」。
  - **真机三症状同根**：设备上还留着 v0.9.5 时代旧 schema 的目录缓存（旧格式星数字段叫 `stars`、头像在顶层 `avatarUrl`、没有 hasInstallers），解析器只认新 schema → 星数全 0、平台全兜安卓、头像地址为空只剩首字母。**缓存键升到 `ghx.apkstore.v2`** 直接作废旧缓存，同时解析器新旧双认（`stargazersCount||stars`、`owner.avatarUrl||avatarUrl`），以后上游再改字段也不至于全零。
  - **目录扩容**：komi-store 除了每日轮换的 `feed/android.json`（150），还有 `most-popular/android.json`（~143 按星排序）与 `new-releases/android.json`（~43）。三源各走各的候选线路（`fetchApkStoreMulti`），`mergeApkStores` 去重保序合并 —— 2026-11-21 真实数据 174 个应用；单源挂了不拖累其它源。most-popular 没有 `latestReleaseTag`，tag 从 `platformReleases.android` 兜底（v0.9.7 已实现，这里吃到红利）。
  - **头像候选加自建站专用域名**：`avatars-githubusercontent-com-{host}`（自建 worker 的通配改写，实测 200）排在原图之后、公共代理之前。
  - **README 译文死链接的真凶是翻译缓存**：真实 Edge 通道实测 9 个 ⟦⟧ 占位符 9/9 幸存，占位符方案本身没问题；设备上命中了 v0.9.6 之前（无 guard 时代）存的纯译文缓存，restore 找不到占位符就退成死文字（截图里唯一活着的「SoftEther VPN」是因为它是名字没翻）。修复：**带 guard 的译文另开缓存命名空间（键尾 `.g`）**，旧条目自然过期。同时 `unguardLinks` 收紧：token 比地址少（通道真吞了）时整段降级纯文字，**不再按顺序硬配** —— 错位的链接比死文字更糟。
  - **详情简介里的 URL 变可点**（`mdlink.linkifyUrls`）：简介不是 Markdown，URL 以前是死文字。译文/原文都做链接化，字符集排除 CJK 汉字与全角标点（「https://a.b/c，后续」不能整句吞成 URL），句尾 ASCII 句读不算 URL。
  - `verify-apkstore.py` 十二段重写（三源合并 13 应用、旧 schema 条目解析、简介 URL 渲染成链接）。单测 1356 → 1366。

- **v1.0.0**：下载选线不再跳动 —— 用户反馈「下载链接加速选择页点一个他会跳到第一个展示，有点难判断」。`DownloadSheet` 的 `order` 以前把手动挑中的线路 splice 到第一行，列表当场重排，刚点的行窜去顶部。修复：**选线只做高亮**（`picked` 只控制 `.on`），顺序完全交给测速排序 + 自建站钉位维持稳定。`verify-dl.py` 补第 3 段：点倒数第二行断言整表顺序不变、有且只有该行高亮。

- **v1.0.1**：发行说明渲染 + 机翻 —— 用户截图里展开发行版，`<h2 id="…">` 与 `**粗体**` 源码全裸、整段英文。根因有两个：说明区一直是 `excerpt(body, 600)` 纯文本截断；`scope.release` 开关有类型、有默认值，但设置页没 UI、组件没接线，等于从没实现过。
  - `ReleasesSheet` 的说明改用 `parseMarkdown` + `MarkdownView` 渲染，展开即翻（新 hook `useDocTranslation`），右上角「看原文/看译文」对照，「译」标与简介一致。
  - **顺带挖出真 bug：翻译会丢粗体**。`block.text` 里没有 `**`，spans 一失效格式全没 —— 现在 `guardInline` 把 strong/em/del 与链接一起占位保护；缓存命名空间升 `.g2`。
  - **双语目录锚点以前全是死链**：标题 id 是下标式 `md-h-<i>`，`#en-v1.3.10` 根本不存在。现在保留显式 id、普通标题生成 GitHub slug，`onAnchor` 滚动到位（实测 scrollTop 0 → 285）。
  - 设置页补「发行版说明」开关，`DEFAULT_SCOPE.release` 默认开。`verify-relnotes.py` 六段；单测 1369 → 1373。

- **v1.0.2**：站内跳转补漏 —— 用户反馈「部分跳转还是跳转到网址而不是留在网站里」。v0.9.6 只把自述与发行说明接进了路由，另外五处能渲染 Markdown 的地方一直没接：Issue 正文与评论、PR 描述与审核意见、通知直读面板的评论（这四处连 `onRoute` 都没传）、个人主页自述（传了 ctx 没传 `onRoute`）、仓库详情简介（老 `fallback` 只认绝对地址，不给 Route）。
  - `mdlink.resolveBareHref` 新增：没有仓库上下文时，绝对 GitHub 地址也映射成 Route；相对路径仍然拒绝（没有基准，拼出来必错）。
  - 五处接线统一用「收弹层 → `pushTo`」，Issue/PR 页直接用 `pushTo`。Issue/PR 的图片顺手接上 `mirror` 加速。
  - `ui/MdImage.tsx` 抽出共用：自述与 MarkdownView 以前各写一份。加载失败给「重试」「不加载」两个动作（重试换 key 重挂 `<img>`，不加载折成一行可恢复的小字）；徽章失败静默消失，不占位。
  - `verify-applinks.py` 八段：简介 URL、Issue 正文 blob/issue 链接、PR 描述与审核意见、通知评论、主页自述全部断言 `window.open` 未调用且标题落到目标页；对照组 releases 仍外开（App 没有该页面，不能误吞）。单测 1373 → 1378。

- **v1.0.3**：翻译补齐 + 图片失败可操作 + GitHub 链接彻底不出 App。
  - 翻译接入 Issue 正文/评论、PR 描述/审核、通知直读（`scope.issue`，设置页第四个开关），译文/原文可切，译标与发行说明一致。
  - 裸 URL 链接化（`splitTextLinks` 统一规则），译文里的地址仍可点；缓存命名空间 `.g2 → .g3`。
  - releases / wiki / discussions 等没有页面的 GitHub 地址改走 `WebOnlyPage`，不再 `openExternal`；`SpanText` 对 github.com 有硬闸。连显式按钮也一起收了：仓库页/详情页/自述/个人页/代码页/发行版/Gist/运行日志的「打开网页」都改成「复制地址」，只留下载与附件上传（它们本来就要系统下载器）。
  - 图片失败给「重试」「不加载」，`MdImage` 两处实现合并。
  - `verify-v103.py` 八段（译文链接可点、裸 URL 站内打开、原文切换、图片重试/跳过）；单测 1379 → 1384。

- **v1.0.4**：修自述目录被压扁。
  - 真机上 25 节目的目录糊成一片：`.toc-item` 被 flex-shrink 压到 14.6px（正常 32.8px），文字只剩一条横切面。加 `flex: none` 后恢复，列表装不下就滚。
  - `verify-toc.py` 六段：25 条高度 ≥26px 且无竖向裁切、面板不越视口、列表可滚、超长标题走省略号、点第 21 节滚动 0 → 1096 且浮层收起、重开高亮随位置走、深色同样正常。
  - 单测不变（纯样式问题，1384 条仍全绿）。

- **v1.1.0**：正式版发布 + 更新通道可选测试版。
  - `update-pref.ts` 从布尔开关升级为三档（正式版 / 测试版 / 关掉），旧键只用于迁移；设置页、个人页、列表横幅在预发布时都标「测试版」。
  - `update.ts` 新增 `UpdateChannel`、`pickBestRelease`、`isPrerelease`；测试通道读 `/releases` 列表按版本号取最高，正式通道仍只认 `/releases/latest`，预发布在正式通道一律视为「无更新」而不是报错。
  - 切换通道立刻重查并置 `silentChecked`，避免一次切换打出两三个请求。
  - CI 支持正式版：tag 注解含 `<!-- release: stable -->` 时取消 Pre-release 并更新 `latest`。
  - `verify-update.py` 八段（含测试版通道与回正式版说明）；单测 1384 → 1396。

- **v1.1.2**：32 路分片 + 断点续传 + 后台下载 + 星标可点 + 多账号默认数。
  - **分片档位**：`ChunkPlan.MAX_PARTS` 4 → 32，`MIN_PART` 1 MiB → 256 KiB。设置页从 2 档改成 6 档（自动 / 4 / 8 / 16 / 32 / 单线程），`auto` 传上限、由原生按大小夹。旧键里的 `multi` 迁移成 `auto`，不会因为升级退回单线程。
  - **断点续传**：新增 `ResumeState`（纯 Java，JVM 可测），记每片已写字节到 `xxx.part.resume`，2 秒一次 + 收尾落盘；总长/片数不符即作废。分片按账本跳过已完成区间，单连接用 `Range: bytes=N-` 从文件长度续。失败/取消不再删 `.part`（只有一字节没写才删，避免预分配空壳被误判成下完）。`DownloadPlugin` 新增 `discard`、`status` 带 `resumeBytes/resumable/resumed`，通知栏标「续传」。
  - **后台下载**：下载中面板给「后台下载」，关掉面板下载照跑；列表顶部 `dlbar` 横幅（1.2 s 轮询、空闲 6 s），点回下载面板，有断点时显示「已下 3.0 MB · 点此继续」。
  - **星标控件**：列表行内 `☆ N` 改成 `role=button`（`stopPropagation`，不误开详情），单账号直接 PUT/DELETE，多账号开面板；点完数字 ±1、金色实心。
  - **多账号默认数**：`ghx.acct.pref.multiCount` = 0/1/2/3，`defaultSelection(tasks, count)` 按顺序取前 N 个；`buildAccounts` 保证当前账号第一。
  - 验证：`test-chunked.sh` 新增账本真值表、分片续传（第二轮只下 3.1/6.3 MB）、单连接续传；`verify-dlparts.py` 改 6 档；新增 `verify-v112.py`（星标点击 + 偏好落盘 + 重载保持）；`check-download-native.py` 增加 11 条续传静态检查。单测 1418 → 1432。

- **v1.1.1**：机翻不再顶掉链接 + 商店改单列 + 多账号偏好。
  - **占位符方案退场**：真机长文里 Edge 会把 ⟦⟧ 本地化成 〖〗、吞掉半边或挪位，restore 失败后按纯译文降级，链接就没了；emoji 还会被啃成 ◆◆（用户截图里的「问号图标」）。现在 `planInline` / `applyInline` 把段落拆成片段单独翻，链接与 emoji 由本地结构保存，restore 拒绝时**保留原块**而不是写半截译文。缓存键升 `.g4` 并混入片段哈希。
  - 纯 URL 标签、emoji/符号片段不送翻（送了只会被改写）；原文有 emoji 而译文变少也判失败。
  - APK 商店两列改单列清单：390 宽下两列把简介压成两行碎字、名字频繁省略。
  - 多账号偏好：`ghx.acct.pref` 存「切回账号是否接着上次看」；每个账号的现场（路由栈/筛选/排序/置顶/快照）落盘 `ghx.ws.<id>`，重启也恢复；删号顺手清掉。设置页「账号与网络」新增开关，关闭后切号回首页。
  - `verify-trkeep.py`（链接存活/坏字回退/译文生效）、`verify-acctpref.py`（开关落盘与重载保持）；单测 1396 → 1418。

- **v1.3.4**：Windows 桌面版 + 键盘不再盖住密码框。
  - **弹层不吃 `.app` 的键盘 padding**：`.sheet` 是 `position: fixed; bottom: 0`，贴布局视口底边；`decorFitsSystemWindows=false` 之后窗口不缩，IME 只报 inset，`.app` 让了位而弹层没让，密钥密码框整块被键盘压住。现在 `--kb = max(--inset-ime, --vv-ime)`，`.sheet` 的 `bottom` 与 `max-height` 都读它；`--vv-ime` 由 `src/lib/keyboard.ts` 用 visualViewport 兜底。
  - **桌面壳 `electron/`**：主进程起 127.0.0.1 随机端口的静态服务托管 `dist/`（不用 `file://`：null origin 的预检会被 GitHub 拒）；外链 `shell.openExternal`；`will-download` 弹「另存为」；窗口尺寸位置记 userData；`preload.cjs` 只暴露 `window.ghxDesktop`。
  - **桌面布局**：`html[data-desktop]` 把 `--content-max` 收到 860px（否则手机横屏的 `100%` 会让仓库行横跨整屏）；设置页隐藏「更新通道 / 应用内下载」，只留「打开 Releases」。
  - **打包**：`electron-builder --win portable`，CI 新增 `desktop` job（windows-latest，`needs: build`），tag 时把 exe 挂到同一个 Release。Linux 本地打要 `wine64 + wine32`，否则 rcedit 改不了 exe 资源。
  - 验收：`scripts/verify-keyboard.py`（19）、`scripts/verify-desktop.py`（14）；键盘脚本反向验证过（`bottom: 0` 时 5 条必挂）。单测 1604 → 1610。

- **v1.3.5**：热门榜（以及所有列表）不再能左右拖。
  - **根因是 overflow 简写**：`.page` 只写 `overflow-y: auto`，按规范另一轴 `visible` 会被算成 `auto` —— 等于 `overflow: auto`。热门页底部「加载更多」是 `.btn.block`（`width: 100%`）再叠 `margin: 0 16px`，比父级宽 32px，`.page.scrollWidth` 变 422（视口 390），整块榜单能横拖 32px，顶栏底栏 fixed 不跟着动，看着就是「展示部分左右移动」。现在 `.page` 显式 `overflow-x: hidden`，按钮留白改用外层 padding。
  - **不要把左右留白写成 `.btn.block` 的 margin**：百分比宽算父级 content 宽，叠 margin 必溢出。要留白就包一层 `div` 上 padding。
  - `.chips` 加 `overscroll-behavior-x: contain`，横滑到头不把回弹传给外层；chips 自身滚动不受影响。
  - 验收：`scripts/verify-hotpan.py`（18）；反向验证过（`overflow-x` 去掉 + 按钮 margin 还原，9 条必挂）。

- **v1.3.6**：云盘（WebDAV）直存直取。
  - `src/lib/webdav.ts` 只做协议：路径规范化、207 解析（`d:` / `D:` / 无前缀都认）、Basic 认证、错误码转人话；网络由 `dav-send.ts` 注入。
  - **密码不落明文**：`ghx.dav.v1` 存地址/账号/目录（随备份走），`ghx.dav.pass.v1` 是 `Vault.sealText()` 封的密文，**不进备份**。
  - **三端通道**：安卓 `CapacitorHttp`（要 `capacitor.config.ts` 里 `plugins.CapacitorHttp.enabled`）、桌面 `ipcMain.handle('dav:request')` 用 `net.fetch`（只放行 http/https）、浏览器 fetch（会被 CORS 拦，报错文案要说明）。
  - **目录自动建**：首次填 `ghx` 目录不存在，`davTest` 遇 404/409 走 MKCOL；`davUpload` 也一样。别把「先去网盘网页版建目录」推给用户。
  - 验收：`scripts/verify-dav.py`（21，自带 `scripts/dav-mock.py`）、`verify-desktop.py` 的云盘 3 条。反向验证过（关掉 MKCOL，4 条必挂）。

- **v1.3.7**：收起 `CapacitorHttp` 的全局接管。
  - `plugins.CapacitorHttp.enabled` 不是「启用插件」，而是让 WebView 把所有 http(s) 请求转给原生（`WebViewLocalServer.shouldInterceptRequest`）。开了它，GitHub 的 `Link` 分页、ETag、ZIP 流一起被接管，`Response` 语义会变。
  - 插件在 `Bridge.registerAllPlugins()` 里无条件注册，`CapacitorHttp.request()` 直接调就走 OkHttp。**只显式调用，不要开 enabled**。
  - 验收：`verify-dav.py` 21、`verify-desktop.py` 17、单测 1644。

- **v1.3.8**：仓库详情新增「在 GitHub App 中打开」。
  - 打开外链走的是 Browser 插件（Custom Tabs），Intent 里写死浏览器包名，装了 GitHub App 也不会跳。新路径是把 WebView 地址设成 github.com 页面，`Bridge.launchIntent()` 拦下非本站导航 → `ACTION_VIEW` → 系统自己挑 App / 选择器 / 浏览器。
  - `location.assign` 收到的是拼出来的字符串，**必须先过白名单**（`isGithubWebUrl`），放行 `javascript:` 等于开脚本口子。
  - 桌面壳没有 GitHub App：文案说实话，点击走浏览器。
  - 验收：`verify-github-app.py` 11 条（反向验证：`hasGithubApp()` 恒真时桌面端 2 条必挂）、`verify-actionorder.py` 13 项、单测 1655。

- **v1.3.8（同一批）**：返回不再丢现场。
  - 路由压上来时页签页被卸载，`useState` 归零 —— 热门搜完点进仓库、返回就回到榜单。
    现在热门 / 星标 / 全局搜索页的「看什么」用 `useKeptState` 保留；切页签仍清空。
  - 商店 / 复刻里钻出来的详情，跳到整页时记下层数，退回来先回那层弹层（`leaveDetailFor` + `sheetReturnRef`）。
  - 验收：`verify-backcontext.py` 18 条，两处反向验证各挂 3 条。

- **v1.3.9**：界面动效（纯 `theme.css`，不动组件逻辑）。
  - 弹层 32px 上滑 0.28s + 遮罩 0.2s；列表前 6 行按 16ms 递进、第 7 行起封顶 96ms；切页签整页 0.16s；按钮 / 行 / chips 按下缩放；桌面 hover 提亮；批量操作条升起、弹层关闭按钮 hover 转 90°。
  - 三条纪律见「样式」一节；`calm` 模式补了 `animation-delay: 0s`（只压时长会逐项闪现）。
  - 踩坑：动画进行中用 Playwright 截图会拍到「双帧叠影」（前一帧背景 + 当前帧弹层），看着像弹层半透明 —— 实际渲染没这回事，所以 `verify-motion.py` 的截图挪到落定后，动效由 `getAnimations()` / `animation-delay` 数值断言证明。
  - 验收：`verify-motion.py` 17 条，反向验证（抽掉 `.page` / `.sheet` 动画与整块 delay）挂 5 条。

- **v1.9.2–1.9.5**（同一批，起因是用户一句「对比，之前所有的有没有少功能？」）：把 79 个 tag 和当前版本做了一次功能对账，补回三处被迭代吞掉的东西。方法见「功能对账」一节。
  - **v1.9.2**：删掉下载自动换线路。用户原话「我选了哪个就用哪个」—— 12 秒不动就自己换一条，看着像「网慢」，实际是「App 不听话」。现在线路只由用户选，失败就报失败。
  - **v1.9.3**：`issues` / `pulls` 两个 `Route.kind` **没有渲染分支** —— 从 md 链接或剪贴板链接进来就是白屏。它们本来就不是独立页面，是 `RepoPage` 的页签，进栈前用 `withListTab` 归一成 `{kind:'repo', tab}`，`pushTo` / `replaceTopTo` / 老存档恢复三处都要过。同一版把 `milestoneExists` 接回列表页（v0.7.0 起是死代码）：筛选里留着一个已删掉的里程碑名，列表会恒空。
  - **v1.9.4**：详情面板补回「在浏览器打开」（`browser`）与「复制克隆地址」（`clone`），13 → 15 项。`browser` 走 `repoPageUrl(mirror, …)` 而不是 `github.com` —— 替代它的「在 GitHub App 中打开」恰好走 github.com，而这批用户打不开。`clone` 给 `.git` 地址，用途是「手机上找到、粘到电脑上 clone」。
  - **v1.9.4（同一批）**：用户页「打开主页」真的打开。这个按钮从 v1.0.1 起就叫「打开主页」，点下去只复制地址 —— 当年把「正文链接不许丢给浏览器」那条规则套到了用户自己按的按钮上。现在拆成 `copyHomepage` / `openHomepageInBrowser`，顶栏补回外链图标按钮（`aria-label` 对比时发现它消失了）。
  - **`package.json` 加 `typecheck: tsc -b`**：根 `tsconfig.json` 是空 `files` + 只用 `references`，`npx tsc --noEmit` 在根上什么都不检查、永远 0 错。这个假绿放过了一个 `openHomepage is not defined`，用户点「打开主页」整页白屏。
  - 验收：单测 2177 → 2225（`routes` 41 条含防回流断言、`action-order` 14 条含「三处清单一一对上」与「外链必须走加速站」）；新脚本 `verify-routes.py`（三集合互校）与 `verify-detailacts.py`（真浏览器点 15 个动作、剪贴板拿 `.git`），`verify-userpage.py` 加 6 条顶栏与行为断言。反向验证 5 次全红：撤 `pushTo` 的归一、撤恢复现场的归一、改 `acts.browser` 名、把「打开主页」退回只复制、删掉顶栏按钮。

- **v1.9.9**：底栏真的透、产物下载有出口、操作清单能藏也能翻历史。
  用户装 1.9.8 之后一条消息里报了六件事，下面是逐条的落地。
  - **底栏通透度**：「按现在这个主题色要像展示的那样透」。问题不在 alpha —— 在 tint
    的颜色。白 tint + `saturate(190%)` 会把背后那片 `#0D1117` 抠成**青灰**
    （真机截图量出 `rgb(18,30,38)`，色相偏了 8 个单位），整块比页面亮一截，
    再加上 `::before` 铺到 44% 的白纱和 `0 12px 30px/26%` 的黑鞋底，读起来就是
    「一块灰板敷在页面上」。改法：tint 换冷灰 `226,233,245`、alpha `0.075 → 0.05`、
    sat `190% → 150%`、白纱 `0.14/0.1` → `0.07/0.05` 且只走 18%、投影收到 `0.16`。
    浅色 alpha `0.1 → 0.06`，选中药丸 `0.55` 白 → `0.3` 白 + accent 8%
    （原来是一块淡蓝实心片，把背后文字整块盖住）。三档 `clear / normal / thick`
    同步下移一档，保持 `clear < normal < thick` 的单调关系。
  - **`verify-glass.py` 加了「穿透率」硬指标**：在胶囊背后铺纯黑 / 纯白底板，
    量玻璃内部被推成什么色。这一条必须是像素级的 —— computed style 里的 `alpha: 0.075`
    看不出「挡掉了多少」，而当时其余所有断言在旧配方下都是绿的。
    实测曲线 `0.05→L15 / 0.075→L15 / 0.13→L19 / 0.18→L23 / 0.35→L35 / 0.60→L53`，
    阈值卡 `L ≤ 18`（再亮就是肉眼能看见的灰纱）。
    采样点也踩过坑：最初取「第 2、3 格之间的缝」，量到的是文字抗锯齿和投影；
    取「第一格左侧 1px」量到的是圆角；最后落在**胶囊 padding 内的正中**
    （纵 8.5%，横 50%），那里既没有药丸也没有图标。
  - **「下载交给浏览器切换不了」**：`mustInner` 里算了 `kind === 'artifact'`，
    于是产物那颗按钮永远 `disabled`。产物确实要令牌，但浏览器的 401 是它自己会报的错，
    用户没有任何风险，禁用它只会让人以为坏了。现在 `mustInner` 只剩
    「原生壳里的安装包」，产物放开，并在按钮下面写清「多半 401，App 不会拦你」。
  - **「产物下载完成没有跳转选项」**：`installable === false` 那一支下完只弹一句
    「已保存」，面板上除了「关闭」什么都没有。现在 `done` 且非安装包时给一颗
    「打开 / 用其他应用」—— 走同一条 `shareApk`（投到公共「下载/ghx」再弹选择器）。
    原生侧顺带修了两处**只对 APK 成立**的假设：`ApkInstaller.share` 不再对 zip
    索要「安装未知应用」权限；`ApkExporter` 的 MIME 由扩展名给，不再一律写成 APK
    （zip 写成 APK 会让系统拉安装器报「无法解析软件包」）。
  - **「仓库操作页可以隐藏操作」**：原来只能排序。隐藏清单单独一个 key
    （`ghx.repo.actionhidden`）保存 —— 和顺序分开，是因为「恢复默认顺序」不该顺手
    把隐藏也清了。排序态每行多一颗眼睛，藏起来的行留在列表里（灰着）+ 控制条上的
    「全部显示」，否则藏完就再也找不回来。
  - **「提交历史在仓库操作里可以直接点开」**：`DETAIL_ACTIONS` 15 → 16 项，
    `history` 排在 `star` 之后，接到 `leaveDetailFor({kind:'commits'})`。
  - 新增 `scripts/verify-dlartifact.py`（13 条）。它**分两段判**：真机上「不能切」的
    根因在源码表达式里，网页端复现不出来，而冒充原生（塞 `window.androidBridge`）
    会把存储栈带进「Preferences 插件没实现」的崩溃 —— 所以静态段读源码钉
    `mustInner` 与 `disabled` 表达式，实跑段钉网页端仍该成立的部分。
  - `verify-detailacts.py` 扩到 30 条：提交历史入口 + 整库请求不带 `path=` +
    隐藏/显示 + 重开仍隐藏 + 「全部显示」。mock 补了 `/commits`（回对象会让页面崩成
    `l.map is not a function`，看着像 App 坏了，其实是门禁自己的坑）、
    `/actions/workflows`、真 zip 的 `/logs`。
  - 验收：单测 2228 → 2235；`tsc -b` 0 错；`vite build`；JVM chunked ALL PASS；
    Javac 单编 `ApkInstaller`（带 `-sourcepath`）通过；
    glass / detailacts / dlartifact / dlroute / commits / smallwin 全绿。
    反向验证两次：把 `mustInner` 写回旧式 → dlartifact 第一项立刻红；
    把 tint 改回白 0.6 → glass 的穿透率断言红（L53 > 18）。

- **v2.0.0**（正式版）：把 1.8.1 ～ 1.9.10 汇总成第一个「手机 / 手表 / 电脑」三包
  齐全的版本。
  - **代码只动了版本号**：`package.json` 2.0.0，`sync-version.mjs` 写进 gradle 的
    `versionName 2.0.0` / `versionCode 20000`。功能与 1.9.10 那一轮完全一致 ——
    没有为了凑大版本号去改代码，也没有把待办塞进这一版。上一个正式版是 v1.8.0，
    之后 1.8.1 ～ 1.9.5 都是预发布，1.9.6 ～ 1.9.10 连 tag 都没打。
  - **为什么这次能一次出三个包**：不是新做的能力，是 CI 早就分成了 `build`
    （ubuntu，出 full + mini 两个 APK）与 `desktop`（windows-latest，出 portable
    exe）两个 job，各自往同一个 Release 挂文件。这轮只是第一次把 tag 推到三样都
    成功的状态，并验证了整条链路。
  - **发版结果**（run `48699315413`，build 2m51s / desktop 3m13s，全绿）：
    APK 20.5 MB、mini 4.4 MB、exe 85.6 MB；两个 APK 证书 SHA-256 都是
    `fd6a8ea4…`（与历史一致，手机版与手表版可互相覆盖安装）；`versionCode`
    20000、`versionName` 2.0.0 由 `aapt2 dump badging` 读回确认；exe 的
    `FileVersion` / `ProductVersion` 都是 2.0.0。
  - **发版说明写在 tag 注解里**，带 `<!-- release: stable -->`（CI 据此走
    `Publish stable release`，`Publish prerelease` 为 skipped），`latest` 从
    v1.8.0 移到 v2.0.0。正文里不写安装包文件名 —— CI 会自动追加带直链的
    `**下载**` 段，手写就会像 v1.3.9 那样出现两份互相矛盾的说法。
  - **核验方法留在这儿**，下次发版照抄：`aapt2 dump badging` 读版本、`apksigner
    verify --print-certs` 读指纹、python `zipfile` 确认 mini 里 0 个 `.ttf` 且
    `index.html` 有 `data-edition="mini"`、读 exe 的 PE 头与 UTF-16 版本串。

- **v1.9.10**：门面换浅色 —— 截图、README、官网一起改。
  - **门面图全量重生成。** `scripts/shots.py` 重写成「浅色门面图生成器」：12 张 png
    + 官网 3 张 webp 一次出完。三条硬约束写在脚本头部：① 主题偏好用 **init script**
    在第一条页面脚本之前写进 `ghx.theme`（打开后 `evaluate` 会先渲染一帧深色，
    截图时机稍早就把深色拍进去）；② 必须**有头**浏览器，headless 不做
    `backdrop-filter`；③ CORS 头要**回显 origin**，不能用 `*` —— App 的请求带令牌，
    属于凭据模式，`allow-origin: *` 会被判成非法值直接失败。
  - **踩了三个坑，都不是产品 bug**：① mock 里 `if path.startswith('/users/')` 排在
    `/users/{login}/repos` 前面，把仓库列表回成了用户**对象**，页面 `.map` 崩在
    「正在读取资料」—— 而请求日志全是 200，比 404 难查得多；② 截图是顺序拍的，
    `settings_shot` 收尾停在二级页，`user_shot` 找不到底栏；现在统一用
    `back_to_root()`（按返回 / 点遮罩把页面收回主界面），弹层靠点遮罩关 ——
    Escape 在浏览器里没有对应事件，App 的「返回」走 Capacitor backButton；
    ③ 启动遮罩存活一两百毫秒，正常等页面就绪拍不到：把 `setTimeout` 换成空操作
    （`ready` 后 120ms 与 4 秒兜底两条路都排不上），再用 Web Animations API 把
    进度条冻在 420ms —— 不冻的话每次落点不同，大概率拍到「条是空的」。
  - **官网 `site/index.html`**：首屏图框的兜底色 `#0d1117 → var(--bg)`（写死深色会在
    图解码前露一个黑框）；截图文案改成「下面是浅色主题，深色一套同样齐」。
    顺带修了两处一直存在的布局问题：`.shot img` 缺 `max-width`、`.shots` 用了
    `1fr`（最小值是内容的 min-content = 420px），三列被撑到 420 宽、第三张溢出；
    ≤620px 切到 flex 横滑后 `grid-template-columns` 仍然生效，把一排挤成两列变体。
    现在固定 `minmax(0, 1fr)`、≤860px 两列、≤620px `grid-template-columns: none`
    的单排横滑（第一张 70%，右侧露出下一张标题栏）。
  - **README**：图注补上「截图都是浅色主题，深色一样支持」；用户主页补一句说明这一屏
    是什么。文案与 1.9.9 的功能一致，没有为了配图去改说法。
  - 验收：`tsc -b` 0 错；单测 2235；`vite build`；107 个 `verify-*.py` 全绿
    （含 `verify-features-doc.py`）；官网在 390 / 834 / 1280 三个宽度实拍无溢出。

- **v1.9.8**：仓库提交历史补上「整库」入口。
  - 路由、`CommitsPage`、`Link` 分页、`DiffView` 全都在，`routeTitle` 也分得清
    「提交历史 / xxx 的历史」—— **唯独入口漏了**：clock 按钮长在 `CodePage` 上，
    而根目录那一屏是 `RepoPage` 自己画的，于是整库历史在界面上点不到，
    只有 README 里恰好写了 `/commits` 链接才进得去。注释当时还写着「目录根上不给入口」。
  - 现在 `RepoPage` 在代码页签的头部给一颗时钟（`tab === 'code'` 才给：
    其他页签各有自己的列表与筛选，配一颗会让人以为它在筛当前页签）。
  - 顺手修「返回丢页」：翻 3 页 → 点开一条 → 返回，列表退回第 1 页，还得再翻。
    列表与页码改用 `useKeptState`（key 带 owner/repo/path/ref），
    并用 `booted` 闩保证「有缓存就不重拉」，滚动位置走 `useKeptScroll`。
  - 新增 `scripts/verify-commits.py`（22 条）：入口在不在、整库请求不带 `path=`、
    分页与到底提示、sha 不重复、详情 diff、返回不丢页、子目录变「文件历史」且带 `path=`。
    反向验证一次：把 `tab === 'code'` 改 `false` → 第一项立刻红。
  - 验收：单测 2228；routes / features（78）/ backcontext / restore / smallwin（61）/
    watch（31）/ dock（14）/ detailacts 全绿。

- **v1.9.7**：修「小窗被当成手表」，并把 CI 上那条 JVM 假红关掉。
  - `watchFormOf` 原来把**任何** `native` 值都当「原生已断言」，于是 `applyWatchForm`
    读到 `index.html` 内联脚本猜的裸 `watch`，直接返回手表结论 —— 永远走不到尺寸判断。
    现在裸 `watch` 只表示「还没结论」。
  - 尺寸层面：宽高比上界 1.45 → 1.3；新增「宽 ≥ 300 且高 > 宽 + 8 → 不是手表」
    （320×360 是自由窗口的默认最小尺寸，0.89 的宽高比分不开它和方表）。
  - `theme.css`：矮窗口那一段的 `:root` 补 `:not([data-form^='watch'])`，整段挪到
    手表段之后 —— 两段都命中时「更窄的那件事」赢。小窗高度 50 / 46 → 52 / 48。
  - `ChunkTest.stallAborts` 只复原了 `STALL_MS`，没复原 `STALLED` —— 后者是 static，
    只在 `startWatchdog` 开头清一次，于是下一条用例的探针被上一轮的「已判死」
    卡住，白等一个窗口后报出「等了 60 秒没有任何数据」（实际 3 秒）。两样 state
    现在在同一个 `finally` 里落回去。
  - 验收：单测 2228；`verify-smallwin`（61）/ `verify-watch`（31）/ `verify-tabdrag`（20）
    与其余 12 个脚本全绿；CI `success`。

- **v1.9.6**：底栏改成 KernelSU 浮动底栏的比例与手感。
  用户贴了一个 Web 复刻（`zjkl0330.github.io/control`），说「我要他一模一样的底栏但是不能略显突兀」。
  - **比例**：高 58 → 62、内边距 5 → 4、离屏 10 → 16、圆角 27 → 31（全胶囊）；
    **每格限宽 96px**，页签少时胶囊自己收窄 —— 占满 350px 时 3 格每格 114px，
    选中块是一条 2:1 的宽条，像一块灰补丁而不是「一格」。
  - **选中块**：从「accent 渐变铺满」改成参考站的「一层薄白」—— 深色 `rgba(255,255,255,.18)`
    + 1px 白 20% 内描边 + 顶光 + 底部内暗，颜色只落在图标与文字上。
    浅色下白色在白底上等于没有，换成 accent 16% + accent 22% 描边（同样是「亮起来的一格」）。
  - **拖动**：按住滑块横拖、跟手、松手吸附、两端橡皮筋 4px、按下图标放大 1.12。
    实现与四个坑见「底栏拖动」一节。
  - **没有抄的**：参考站的 `backdrop-filter: url(#ksu-lens)`（边缘透镜折射）。实测
    Chromium 认这条声明但不产生任何像素变化，抄过来只多一层 GPU 开销。
  - **小窗被误判成手表**（同一版修掉）：`verify-smallwin.py` 报 320×360 的底栏只有 34px、
    弹层变全屏。两条独立的因叠在一起：
    1. `looksLikeWatch` 的宽高比上界 1.45 把 320×360（0.89）圈了进来 ——
       那是安卓自由窗口的默认最小尺寸，不是表盘；
    2. 更隐蔽的一条：`watchFormOf` 把任何 `native` 值都当成「原生已经断言」，
       于是 `applyWatchForm` 读到 `index.html` 内联脚本猜的裸 `watch`，
       直接返回手表结论、**永远走不到尺寸判断**。视口从手表尺寸放大回手机也不会恢复。
    修法：`watch` 只当「还没结论」处理，往下走尺寸判断；另加
    「宽 ≥ 300 且高 > 宽 + 8 → 不是手表」这一条把最小自由窗口排掉；
    `theme.css` 里矮窗口那一段的 `:root` 补 `:not([data-form^='watch'])`，
    并把整段排到手表段之后 —— 两段都命中时，「更窄的那件事」赢。
  - 验收：新增 `scripts/verify-tabdrag.py`（20 条）；metaball / iostabbar / snappy /
    glass / dock / swipe / watch / smallwin / features / overflow / motion 全绿。
    `verify-watch.py` 里那条写死「58px」的断言改成「≥56px」—— 它要断的是
    「手机没被手表规则收窄」，不是某个具体像素。`verify-smallwin.py` 同理：
    把「底栏高度 50 / 58px」换成区间 + 「不是手表那档」的语义断言。

- **v1.9.1**（稳定版）：能匿名读的就不花令牌，冷启动的响应落盘，后台不再替用户轮询。
  - **公开只读接口先拿匿名额度发**（`lib/anon.ts` + `GitHubClient.request`）：匿名配额是与令牌那 5000 次**完全分开**的另一份预算，公开仓库的元信息、自述、目录、发行版、分支、语言、公开搜索都能匿名拿到同样的字节。匿名回 404（私有仓库）/ 401 / 403（要登录、被限流）后再换令牌重发一次 —— 多花一次往返，省下一次令牌额度。
  - **分类写成白名单 + 黑名单双表**：`PUBLIC_GET` 列可匿名的路径，`PERSONAL_GET` 列「看着公开、实际跟人走」的（`/user`、`/user/starred/o/r` 的 star 状态、通知、订阅、collaborators、actions）。个人表优先 —— 宁可多用一次令牌，也不发一个必然失败的匿名请求。`/search/code` 明确不放：匿名本来就要登录。
  - **网络层失败不再换令牌重试**：早先的写法把匿名抛出的 `NetworkError` 吞掉、拿令牌把整条请求重打一遍（还带两次重试），一次断网被记成三次失败。断网时换谁发都一样，原样抛。（这个缺陷是写单测时被「期望 rejected 却 resolved」抓出来的。）
  - **两份额度分开记账**（`Quota`）：`x-ratelimit-resource` 区分 core / search，没有这个头的老镜像按路径推；`client.rate` 仍是「最近一次请求」的额度，看板的「接口配额」只认 `client.quota.token` —— 否则匿名优先之后，用户的 5000 次会突然显示成 59。
  - **响应缓存落盘**（`lib/persist.ts` → `PersistentCache`）：只存公开只读（`isPersistable` 与 `canGoAnonymous` 同一套口径），按账号分文件（`ghx.rc.v1.<账号>`），单条 96 KB、总量 1.2 MB、存活 12 小时，攒 800 ms 合并写一次；锁库前 `flushCache()` 强制落盘。冷启动内存缓存空着时直接用它顶上，并回填 ETag，下一次重新拉取就能走 304。
  - **写操作把磁盘那份也清掉**：`invalidationPrefixes` 的结果同时作用于内存与落盘，否则下次冷启动又把刚改掉的数据读回来。
  - **后台不轮询**（`lib/pollgate.ts`）：`shouldPoll` 要求「前台 + 可见 + 过了最小间隔」三个条件同时成立；`shouldCatchUp` 管「刚切回来值不值得补一次」；`pollInterval` 让流水线空闲时从 12 秒退到 2 分钟。前台状态由 `appStateChange`（原生）与 `visibilitychange`（网页）共同维护。通知轮询、流水线轮询都接了这条闸门。
  - **热门预取只在花令牌时才做**：匿名时搜索额度只有 10 次/分钟，三档一预取就去掉三成，索性停掉。
  - 验收：单测 2124 → 2177（`anon` 13 条、`persist` 15 条、`pollgate` 13 条、客户端匿名与落盘 10 条、配额 2 条）；`scripts/verify-tokensaving.py` 八段（[A] 公开仓库请求全不带 Authorization 且匿名的确成功 → [B] 私有仓库匿名先试 404 再换令牌 → [C] `/user` 与 `/user/repos` 一条不匿名 → [D] star 的写请求带令牌 → [F] 看板配额是令牌那份 → [G] 重载后同一仓库不再请求元信息 → [H] 无 pageerror）。反向验证：让 `canGoAnonymous` 恒假，[A] 与 [B] 共 4 条立刻红。
  - **发版为正式版**：tag 注解带 `<!-- release: stable -->`，Release 不勾 Pre-release、占用 `/releases/latest`。

- **v1.9.0**：热门页接了第三方榜单（一种→三种），加了「关于」页（后按用户要求从设置挪到「我的」），官网改挂在本仓库的 GitHub Pages 上。
  - **问题不在「榜太少」，在「榜太偏」**：原来那份榜是 `search` 近似 —— `created:>=… stars:>=10` 再按日均涨星重排，回答的是「最近新冒头的小仓库」。大仓库天天涨的星比它多，却永远进不了这张表；原站 `github.com/trending` 那份「过去 24 小时涨得最多」在 App 里根本看不到。
  - **选源就地验证过（2026-12-08）**：OSS Insight 的 API 12 月 4 日已关停（410，附关停公告）；`api.gitterapp.com` / `gh-trending-api.*` / `gh-stars.com` / `gitstar-ranking.com` 要么域名不通、要么 404；HackerTab 的数据接口对任何版本号都回「Outdated version」。活下来且能用的只有两家：**GitStock**（`gitstock.org/api/v1/github/trending`，逐小时抓原站存快照，回 `ACAO: *`，带 `stars_gained`，还支持 `description_lang=zh` 直接要中文简介）与 **HelloGitHub**（`api.hellogithub.com/v1/?sort_by=featured&page=N`，中文人工精选，20 条/页带 `has_more`，但**没有 star 字段**）。
  - **两份榜的能力不一样，界面就得分开**（见「第三方榜单」一节）：Trending 没有语言筛选（上游只存全语言榜）、精选没有时间档也没有星数。共用一套控件的结果是一排假按钮和满屏「★ 0」。
  - **星数缺失写 null 不写 0**：`TrendItem.stars` 与 `Repo.stargazers_count` 分开表达，界面靠前者决定要不要显示星数；`delta` 同理（上游没给涨星就不摆「+0」）。
  - **不要二次机翻**：第三方给的本来就是中文，`descItems` 对第三方来源恒为空，省掉一轮批量翻译（一次 60 条）。
  - **署名与出处**：列表底部固定一行 `数据来自 GitStock（gitstock.org）· 非 GitHub 官方榜单`，来源名可点（`onOpenLink` → `openExternal`）。第二行没有出现「来自 xxx」就说明用户不知道自己在看谁排的榜。
  - **网页端读不到精选**：`api.hellogithub.com` 只对 `hellogithub.com` 自己回 `ACAO`（`Origin: http://localhost:5173` / `null` 都没有），所以 `fetch` 必被拦；原生端走 `CapacitorHttp` 才读得到。为此把「连不上」抽成 `TrendNetError`，精选在网页端要把话说明白（「用 App 打开这一榜」），不能甩一句「换个网络再试」。
  - **换来源要清现场**：`HotPref` 加 `source`（老偏好没有就按 GitHub 读）；第三方缓存按 (来源, 周期) 存，不按账号分 —— 公开数据换号看到的是一样的；切来源先贴目标来源的缓存再请求，找不到才露骨架。
  - 验收：单测 2060 → 2085（解析 19 条：脏条目丢号重排 / 涨星 0 / 星数缺失 / 无时区时间按 UTC / 重复去重；取数 5 条；缓存 6 条；来源表 5 条）；`scripts/verify-trends.py` 六段（默认 GitHub 有语言筛选 → 切 Trending 后语言筛选消失但涨星与署名都在 → 切精选没有时间档也不出现「★ 0」→ 接口 502 时红条说实话 → 切回 GitHub 控件复原 → 全程无 pageerror）。反向验证：把星数兜底改成 `stars ?? 0`，[C] 立刻报 `★ 0`。
  - 顺带补了两条约束进脚本：手表 280px 下两排分段控件 + 三行榜单仍放得下（截图 `docs/screenshots/trends-trending.png` / `trends-hellogithub.png`）。
  - **关于页是独立路由**（`{kind:'about'}`），不是弹层：作者、12 条功能、5 条免责、四个官方链接加起来两屏多，塞进底部弹层只能靠内滚动，返回键语义也乱。路由表里同时进 `PANEL_KINDS` —— 它是配置面板，恢复现场时不能停在「关于」上，否则一启动就在看作者。
  - **头像不放大图**：两张 144px WebP（4–7 KB）进 `src/assets/avatars/`，官网另存 192px 一份。原作者 827802685 不是 GitHub 账号（`api.github.com/users/827802685` 回 404），头像是按 QQ 号从 `q1.qlogo.cn` 取的；**这张是推断，未经本人确认**，换图只需替换同名的两个文件。已确认的那位直接写 `href`，没有公开主页的那位 `href: null`，不给假链接。
  - **文案收在 `lib/about.ts`**：关于页和官网写的是同一批事实，一边改一边忘就会「App 里说是 A、网页上说是 B」。`about.test.ts` 断言作者名、作者介绍、官网地址、免责关键词在两边都在，官网漏一条就红。
  - **官网是单文件**（`site/index.html`，CSS 内联、零 JS、零统计）：白底 + `#d0d7de` 描边，色值直接对齐浅色主题，不跟随系统深色。手机端「界面」三张截图是横向 scroll-snap，不竖着排三屏。
  - **官网发布在 ghx 自己的仓库里**（`https://zjkl0330.github.io/ghx/`），由 `.github/workflows/pages.yml` 在 `site/**` 变动时把目录作为 artifact 交给 Pages（Settings → Pages 的 Source 必须是 GitHub Actions）。早先建过独立的 `<用户名>.github.io` 仓库只为让路径不带前缀，代价是多养一个仓库、官网改动要去另一处提交，已删。项目站点挂在子路径下，**页面里所有资源引用必须写相对路径**（`assets/…`，不能 `/assets/…`），只有 `canonical` / `og:url` / `og:image` 三处写绝对地址。
  - 验收：单测 2085 → 2097（关于页 12 条）；`scripts/verify-about.py` 七段（入口在「我的 · 版本」组里且与当前版本同组、设置页没有第二条路 → 标题与副标题 → 两位作者与角色 → 两张头像 `naturalWidth>0` → 四组功能 12 条 + 5 条免责 → 点官网打开 `https://zjkl0330.github.io/ghx/` → 返回一次落到「我的」、再一次回主界面 → 280px 不横向溢出 → 无 pageerror）。反向验证：把作者数组砍成一位，[B] 立刻红。
  - **「关于」从设置挪到「我的 · 版本」**（用户原话：「关于转移到我的里吧」）：
    - 挪的理由不是腾地方，是**入口跟着问题走**：关于页回答「我在用的东西是什么」，和上面那行 `当前版本 v1.9.0` 是同一个问题；设置页只管「改了会怎样」。放在两处更糟——两处入口迟早有一处忘了改，用户还会以为点进去是两个不同的页面。
    - 设置页整组删掉，只留一行注释指向新位置；`verify-about.py` 因此**反向加了一条**「设置页里不该再有 `关于 ghx` 行」——删了入口却没删脚本断言，这功能就再也没人守。
    - 入口副标题不再重复版本号（紧邻的 `当前版本` 行已经写了），改成「作者 · 功能介绍 · 免责声明 · 官方网站」；脚本改成断言「与当前版本同组」而不是「副标题里有版本号」，这样挪出这个组会立刻红。
    - 返回链路随之变短：关于 → 我的（一层）→ 主界面（二层）。`[E]` 改成退一次必须是「我的」，退两次顶栏不再有返回键；并给标题取值加了兜底（退过头时页面没有 `.page-title`，原来会抛 30 秒超时，报错里看不出是哪一步坏的）。
    - 反向验证：把 `AboutPage` 的 `onBack` 临时改成连退两层，`[E]` 立刻两条红（「退回我的」拿到的是「没有顶栏标题，已经退出子页」）。
    - 验收：`tsc -b` 0 错；单测 2124 仍全过（这次只动视图与脚本，没有新增纯函数）；`verify-about.py` 全绿（含新增的「设置页无重复入口」）。
  - **商店退回来不再多垫一层仓库整页**（跑 `verify-backcontext.py` 时暴露的既有缺陷，顺手修掉）：
    - 症状：热门 → APK 商店 → 某应用详情 →「仓库主页」→ 返回，第一次退回商店（对），第二次关掉商店却发现自己站在**仓库整页**上，还要再按第三次才回热门。一次返回被拆成了两次。
    - 根因在 `popTo` 那段「补一层仓库整页」：它原本对所有 `fromDetail` 页面一视同仁，为的是让详情面板退回来时浮在仓库页上而不是浮在热门列表上。但商店（`apkstore`）是**热门页**上的浮层，底下本来就没有仓库页，补出来的那层就是凭空多出来的。
    - 修法：条件加 `back.sheet !== 'apkstore'`。复刻 / 发行版那些面板仍照旧补 —— 它们是从仓库页推开的，底下必须有那页仓库托着。
    - 脚本同步补了两处：`pg.route(va.FEED_URL, handle)`（商店目录走 `raw.githubusercontent.com`，不拦它 `store` 恒为 null，顶栏那个「APK 商店」按钮压根不渲染，第 2 段会超时 —— 这是 1.9.0 把入口收进顶栏后脚本没跟上的旧账）；「再退一层回到热门」从两步改回两步（中间多出来的那步已随本次修复消失）。
    - 反向验证：把 `back.sheet !== 'apkstore'` 去掉，脚本「再退一层回到热门」立刻红（底栏还没回来）。
  - **md 阅读与返回**（同一版补齐，用户原话：「仓库里的 md 文件无法正常显示只能显示代码形式」「从自述文件直接跳转那里再返回不会返回上一级」）：
    - **md 不再当源码显示**：`CodePage` 对 `.md` 默认走阅读器（`wantsDocView`），想看原文点文件栏的终端图标切过去；`startRaw` 让「文档页右上角看源码」那一跳直接落在源码上 —— 否则落回来又是一份渲染好的文档，按钮等于没生效。`raw` 不进 `routeKey`：同一份文件换个看法算同一页。
    - **同仓库的另一个 md 就地换内容，不压新层**：`sameRepoDoc` 只认「同仓库的另一个文件」（外站、目录、纯锚点、本文件都返回 null），`openDocLink` 据此把栈顶换掉；退一次就回到原来那份，而不是「点了几次 md 就要退几次」。
    - **`probe` 必须一路透传**：`SpanText` 在**渲染期**要问一次「这条链接外层管不管」来决定渲染成文字还是按钮。那一趟只能问、不能跳 —— 早先 `ReadmeSheet` 的 `renderBlock` 里少传一个参数，外层就把渲染当成点击，**文档一铺出来就自己点走了正文里那条链接**（症状是「点 README 却落到 docs/guide.md」）。
    - **位置只有两种滚动容器**：仓库页/代码页/整页文档都是外层 `.page` 在滚，弹层阅读器是 `.sheet` 在滚。`readScroll()` 两个都看；`openDocLink` 记录时 `doc` 与 `code` 两种栈顶都算「正在看这份文档」（只认 `doc` 会让从文件列表进来那条路永远记 0）。恢复位置只认 `path/anchor/scroll` 三个值，**不认 `p.doc` 对象**——App 每次渲染都新建字面量，拿它当依赖会反复重跑、把用户滚到的位置一次次重置回 0。
    - **整页阅读不再画两遍头**：外层 `PageHeader` 已有返回+文件名+归属+看源码，阅读器在整页模式下只留一条工具行（目录/重新拉取）。以前顶上并排两个返回箭头、两行同名标题，按哪个都退一层。
    - **弹层里的自述也逐层退**：弹层模式没有路由可挂，`localDoc` 在组件内记住「当前读到哪一份」，点 md 就地换内容、弹层不消失；标题左侧给「返回上一份」。`restsOnReturn` 决定「被整页顶掉的弹层退回时放不放回来」——只认自述/发行版/复刻/Star 名单/详情这几层，表单类（新建仓库、加令牌、备份）不放，免得把人塞回半张填了一半的表。
    - **从详情弹层飘出来的页面**退回时先补一层 `repo` 路由再弹详情，不再出现「浮在仓库列表上的详情面板」。
    - 验收：单测 2097 → 2124（`restsOnReturn` 3 条、`codeRouteOf` 与 `raw` 4 条、`sameRepoDoc` / `resetForDoc` / `docBlocks` 等 20 条）；`scripts/verify-md-reader.py` 七段（[A] 渲染而非源码 + 看源码往返 → [B] 就地换读且返回接住原位置 → [C] 一层一层退到仓库页 → [D] 只有一条返回 → [E] 看源码落回源码、退回文档位置还在 → [F] 弹层内换读与返回上一份 → [G] 无 pageerror）。反向验证两条都做过：去掉 `probe` 透传 → [A] 立刻红并复现「点 README 落到 guide」；把记录条件收紧成只认 `doc` → [B] 的「回到原来的滚动位置」变红。

- **v1.8.2**：点 star 报「连不上 GitHub」的回归修复，外加把「列表接口回 200 但不是数组」这一类收干净。
  - **star 的根因不在网络**。v1.8.1 加超时的时候引入了 `watchBody`：为了把超时生命线延长到「body 读完」，它用 `new Response(body, { status })` 重造响应。规范禁止 204/205/304 带体，构造器直接抛 `TypeError: Invalid response status code 204`，被包成 `NetworkError` → 界面「连不上 GitHub，检查网络或换加速站」。原代码以为 `if (!res.body)` 能挡住 204，但经代理 / Service Worker / 部分 WebView 时 204 会带回一个空的 ReadableStream，`res.body` 不是 null，于是照样走到重建那步炸掉。GET 200 有体永远走不到，所以症状是「能看不能点」。修法是新增 `NULL_BODY_STATUS`（101/204/205/304）按状态码显式绕开，不再只信 `res.body`。
  - 顺带给 star 的 PUT/DELETE 开重试：`request()` 新增 `retryable` 选项，仅调用方显式传入时生效；POST/PATCH 保持不重试（重发会有副作用）。取消 star 的 404 当成功（GitHub 对「本来就没 star」回 404，用户要的结果已达成），star 的 404 照旧抛错。
  - `lib/as-array.ts` 新增 `requireArray`：数组就用、null/undefined 给空列表、其余抛 `NotAListError`。用在首页 repos、星标、复刻、发行版、star 名单五处 —— 这五处「0 条」会被用户读成「我的账号没有仓库」，所以不能像分支页那样静默给空列表，要明确说「服务端返回的不是列表，该换线路」。`RepoList` 的「刷新失败：x。」会叠双句号，拼接前剥掉末尾句号。
  - 表情回应的「拉过了」从布尔改成记「从哪拉来的」（target + login）：Issue 详情从 A 的 #5 换到 B 的 #5 时组件实例被复用，布尔仍是 true，会显示 A 的计数。抽成 `shouldFetchReactions` 纯逻辑，顺手加 in-flight 闸与「回来时宿主已变就丢弃」。
  - 令牌页补「去 GitHub 创建」直达（经典 PAT 预填五个 scope 与描述；细粒度只送到创建页），手表上改为复制地址 —— 227px 里过不了登录与 2FA。
  - 发行版附件长按 480ms 复制 **github.com 官方直链**（不是自建镜像，发出去的人才打得开）；通知页在未读/全部下加原因筛选（`mention` 与 `team_mention` 要一起算）；令牌过期时间改读 `github-authentication-token-expiration` 响应头，以服务端为准、手填兜底。
  - 测试侧修一条自己坑自己的用例：`ChunkTest` 把静态 `STALL_MS` 改成 800，复原语句写在 `fetch` 之后，前面任何一步抛异常就跳过复原，后续用例全在 800ms 窗口里跑、报错文案却写着「12 秒」。改成本地 try/finally，并加一条断言盯 `STALL_MS` 是否回到 12000。
  - 验收：单测 2005 → 2049；`verify-starretry.py` 四段（204 直通 / 抖动自愈 / DELETE 同理 / 真断网仍报错），去掉 204 保护重跑时第一段就复现用户症状；`verify-repolist-asarray.py` 三段（含真数组对照防假阳性）。反向验证都做过：去掉 `NULL_BODY_STATUS` → 根因用例变红；去掉 `retryable` → 3 条重试用例变红。
  - 注：v1.6–v1.8.1 的逐版细节见各 tag 注解（`git tag -l --format='%(contents)' vX.Y.Z`），本清单不再补录。

- **v1.5.6**：仓库里能建文件、能传文件了，顺带把重复请求砍掉一半。
  - **目录视图多了「新建文件」「上传文件」**。之前只有仓库整页的代码页签根目录有「新建」，进任何子目录之后就没有入口 —— 用户的原话是「在文件夹里面新建文件」。
  - 新建走 `route.isNew` 显式标记，不再靠 `path` 是否为空推断：从 `docs` 点新建会带 `path=docs`，非空就会被误判成「编辑已有文件」，先 GET 一次拿到 404 再报错。顺带修了同源的 README 新建问题（`onEditReadme` 没有 sha 时也只传了 `path='README.md'`）。路径框预填 `docs/`，用户接着敲文件名。
  - 上传只发 **一次 PUT**：GitHub 的 contents 接口会把路径里缺的目录一起建出来，不需要预检、不需要 MKCOL。文本在 JS 侧用 `decodeBase64Utf8` 还原后交给 `putFile`（它内部按 UTF-8 重新编码），二进制原样走 `encoding: 'base64'` —— 反过来把 png 当文本读，第一个非法字节就变 U+FFFD。
  - 选文件**一律读 base64**，不分两套通道：`ACTION_OPEN_DOCUMENT` 只能按一种方式读，选之前不知道用户要挑什么。原生新增 `pickFileBase64`（读字节 → `Base64.NO_WRAP`，限 8 MB），回调方法名必须与文本那个不同，否则 Capacitor 会把结果交给错的分支。
  - **减少令牌调用**：`getMeta` 的根路径原来拼成 `/contents/`，仓库页的 `listDir` 拼的是 `/contents`，两个缓存键 → 点一次「浏览」白打两次网络（实测 3 次 → 1 次）。现在统一不带尾斜杠，且 `RepoPage` 拉根目录不再传 `default_branch`（不传 ref 拿到的就是默认分支，结果相同、键相同）。
  - 验收：单测 1748（新增 8 条：拼路径 / 取目录 / 路径校验 / 二进制判定 / 422 提示）；`scripts/verify-upload.py` 16 条 —— 入口存在、新建预填 `docs/`、PUT 路径落在当前目录、二进制 base64 与源文件逐字节一致、中文文本能还原、只发一次 PUT、根目录只拉一次、227px 下两按钮同排不溢出。`verify-watch.py` 29/29 无回归。**真机未验** —— SAF 返回 base64 的实际耗时、8 MB 文件在低端机上的内存峰值只能在设备上看。
  - 上传上限 8 MB（原生与前端对齐）；再大的东西该走 Release 附件，不该进 git。

- **v1.5.5**：手表上系统字体放大后，仓库名旁的徽章被切掉半个字。
  - 圆屏可用 124px，字体 180% 时「名字 + Private + APK」要 132px、200% 要 143px，超出部分被 `.row-l1` 的 `overflow: hidden` 切掉。徽章按手表字号收一档（10.5→8.5px、padding 6→4），1 倍下三件套 116px 一行放得下；再大就换行兜住。手机端不动。
  - `verify-watch.py` 加一条：2 倍字号下注入 Private + APK + Archived，断言 `scrollWidth` 不超 `clientWidth`。撤掉修复报 `227/124`，恢复后 `124/124`。

- **v1.5.4**：下完的包能放到用户看得见的地方（设置 → 下载 → 保存位置）。
  - **不直接改写下载目标目录**，这是关键取舍：32 路切片与断点续传靠 `RandomAccessFile` 在固定偏移上写，MediaStore 的 `content://` 给不了可 seek 的句柄，换过去等于把续传和并行全砍掉。所以做成「下完再拷」——`ChunkedFetch` / `ResumeState` / `DownloadHub` 一行未改。
  - `ExporterPlugin.saveDownload`：Android 10+ 写 `MediaStore.Downloads` 的 `Download/ghx`（`IS_PENDING=1` 占位、复制失败删条目），**不需要任何存储权限**；Android 9 及以下没有免权限的下载集合，自动降级成「每次询问」的 SAF 面板 —— 不静默失败，也不为这一个入口去申请全盘读写。
  - 三档：`inner`（默认，旧行为）/ `system`（自动另存）/ `ask`（SAF，可存云盘）。键 `ghx.download.savedir`，缺失与坏值一律回落 `inner`。
  - 另存在调起安装器**之前**做：安装器一起来页面就退到后台，复制可能被 Cached Apps Freezer 掐掉；本地拷 5–25 MB 不到一秒，不值得为这点时间把顺序反过来。另存失败不挡安装 —— 私有那份是好的。
  - 安装仍走私有目录那份：`FileProvider` 只覆盖 `external-files-path`，公共目录里的文件在 Android 11 上只能用 `content://` 访问，改安装入口得不偿失。
  - 验收：单测 1740（新增 13 条：解析回落、三键不撞、各档文案）；`scripts/verify-dlsavedir.py` 5 条（默认不写存储、切换落盘、刷新记忆、切「交给浏览器」后整块消失）；完整版 21.4 MB / mini 4.5 MB 均含 `saveDownload` 与 `ghx.download.savedir`。**真机未验** —— MediaStore 的实际落盘路径、同名冲突时系统自动加 `(1)` 的行为只能在设备上看。
  - 顺带修手表上的一处文字重叠：筛选行三档（全部 / 公开 / 私有）用的是 `.seg button { flex: 1 }`，227px 下每档只剩 28px，而「全部 3」要 44px —— 文字溢出按钮、压到隔壁那一档上，三层字叠在一起。手表下改成按内容宽度排（40px）、隐藏计数、排序按钮只留图标，容器留横向滚动兜底。判据进 `verify-watch.py`：量按钮宽度，28px 那种必挂。
  - 第二处：系统字体放大到 180% 以上时，圆屏那 124px 装不下「名字 + Private + APK」（1.8 倍要 132px、2 倍要 143px），`.row-l1` 的 `overflow: hidden` 把最后一个徽章切掉半个字。徽章按手表字号收一档（10.5→8.5px、padding 6→4），1 倍下三件套 116px 一行放得下；`.row-l1` 再允许换行兜住大字。手机端不动。断言用注入「Private + APK + Archived」三个标凑满，撤掉修复时 `scrollWidth 227 / clientWidth 124` 必挂，恢复后 `124/124`。
  - **全站重叠巡检的结论**（临时脚本，未入库）：用 `Range.getClientRects()` 量文字墨迹，四条判据各算各的 —— 两段文字相交、文字越出自身盒子、文字压在 `<img>` 上、文字被 `overflow: hidden` 裁掉。覆盖 13 个页面 / 弹层 × 390 / 320 / 227 × 1.0 / 1.3 / 1.5 / 1.8 / 2.0 倍字号 × 浅色深色 × 横屏，共 60 余次扫描，除上面两处外 0 命中。检测器本身用「注入式探针」验过：人工造出四种破坏（负 margin 压字、按钮压到 8px、图片盖住标题、容器裁切），四条判据全部报出 —— 不做这一步，「0 处」只是「检测器没工作」的同义词。

- **v1.5.3**：手表版独立安装包 mini，4.4 MB（完整版仍 21 MB）；两包同码同签，互为替代安装。
  - 字体声明从 `theme.css` 拆到 `styles/font.css`，由 `index.html` 带 `data-ghx-font` 的 `<link>` 引入 —— 不在 `theme.css` 里，vite 处理样式时就不会顺手把 TTF emit 出来。`vite.config.ts` 的 `editionPlugin` 在 `--mode mini` 下删掉这条 link、给 `<html>` 打 `data-edition="mini"`，`generateBundle` 再断言一次（产物出现 `.ttf` 或 CSS 里还有字体引用就让构建失败）。
  - `src/lib/edition.ts` 的 `EDITION` 由 define 编译成字面量，决定三件事：`font.ts` 强制系统字体、设置页把字体开关换成一行说明、`pickApk` 选 mini 资产（完整版忽略 `-mini`，手表版优先 `-mini`、缺失回退完整版）。
  - **CI 连挂两次，三个坑叠在一起**：① `cap copy` 是覆盖不是镜像，`assets/public` 里上一轮的 22 MB TTF 不会自己消失；② 即使 `rm -rf` 了，Gradle 的 `merged_assets` / `compressed_assets` 是按增量更新的，删掉的文件不会从缓存剔除，`mergeDebugAssets` 跑了也白跑；③ 验字体用 `unzip -l | grep`，runner 上没装 unzip 时读空输入，检查静默通过。现在复制前 `rm -rf`、打包前删 assets 中间目录、检查改用 `python3 zipfile`。
  - 验收：单测 1732（新增 5 条 `pickApk`）；mini 产物 dist 1 MB、零字体请求、设置页无字体开关；`verify-watch.py` 25/25（在 mini 产物上跑）、`verify-150.py` 全过；CI 两包都过签名指纹校验。

- **v1.5.2**：手表适配（Wear OS / 安卓 11），同一个 APK 自动切换；顺带修对比页换方向的错位。
  - 判定链三层，见「手表适配」一节：`index.html` 内联脚本按视口先猜、`lib/watch.ts` 运行时再判、`WatchBridge.java` 用 `UiModeManager` + `isScreenRound` 给最终答案。三处阈值必须一字不差，否则首帧会按手机布局绘一遍再跳。
  - 布局是纯覆盖层（`html[data-form^='watch']`，theme.css 末尾），76 个组件一行没改。手机侧零影响，`verify-watch.py` 里专门有一条拿 390×844 对照。
  - 三个数调出来的：圆屏 `--watch-side: 13vw`（454px 表约 30px 才躲开弧线）、底栏压到 34px 并抬到 `--watch-bottom: 12vh`、列表描述整条不显示（227px 下一句简介占三行，一行 99px，一屏连一条都放不下）。
  - 弹层全屏后 `inset: 0` 把原来的 `bottom: var(--kb)` 盖掉了，键盘高度改从底部内边距扣，不然输入令牌时最后一行压在键盘底下。
  - 顺带：`compare` 页换方向不清旧 data（新标题挂旧内容）、无请求序号（慢请求盖新结果）、300 文件 / 250 提交硬上限无提示 —— 全部补齐，`compareTruncation()` 让文件 pill 显示 `≥300`。
  - 环境踩坑：`/root/.gradle/init.gradle` 里 `url` 少等号且 `mavelCentral` 拼错，Gradle 8.11 直接解析失败；wrapper 从 github 拉分发包会挂死，改用腾讯镜像；Capacitor 7 写死 `sourceCompatibility 21`，JDK 20 报 `invalid source release: 21`，换 JDK 21。三条都写进「构建」一节。
  - 验收：`verify-watch.py` 25 条（227 圆屏 / 320 方屏 / 390 手机）、`verify-compare.py` 18 条、`verify-150.py` 回归、单测 1727。真机未验。

- **v1.5.1**：多账号下热门榜被单账号的令牌拖垮 —— 截图里是一条「组织策略拒绝」加整页空白。
  - `HotPage` 新增 `fallback`（匿名 client）：请求抛 401 / 403 / 422 时用匿名额度原样重放一次，成功后顶部一行说明「当前账号的令牌读不了搜索，这份榜单走的是匿名额度」，**不弹红条**。匿名也失败就照常报错，不假装成功。
  - `api.ts` 的 422 文案不再一口咬定组织策略 —— 那句本是给「建仓库」写的，套到只读搜索上纯属误导。改为「请求未被接受（422）：参数或可见度不符合要求，也可能是组织策略限制」。
  - 换账号时新号还没存过热门偏好，`range` / `lang` 要回默认（本周 / 全部语言）：原代码 `if (!pref) return` 会让 B 一进来看到 A 选的「今日 · TypeScript」。
  - 验收：`verify-multiacct.py` 16 条（A 正常 → 加 B → B 的 search 被 mock 成 422 → 榜单照出、说明出现、无红条、筛选复位 → 切回 A 提示消失、筛选还在），并断言请求日志里 B 的 422 之后确实有一次 anon 200。

- **v1.5.0**：把「GitHub 有、App 没有」的四项补齐 —— 发行版页签、任意两分支对比、关闭原因、单条通知订阅。
  - `routes.ts`：`RepoTab` 加 `releases`（五个页签一行放得下，「发行版」三字不裁）；新增 `compare` 路由，`routeKey` 必须带 `base...head`，否则同仓库换个方向会被 `pushRoute` 当成重复路由吞掉；`routeLabel` 是穷尽 switch，加路由不补会直接编译失败 —— 这次就是这么被拦下的。
  - `ReleasesPage`：只读列表（预发布 / 草稿标、附件数、累计下载），点某条把 tag 交给 `ReleasesSheet`，面板用 `initialTag` 定位展开：先 `setExpanded`，下一帧再 `scrollIntoView`。展开前高度还没撑开，同一帧滚会滚空。创建 / 编辑 / 删附件一律不重写，那套已经带翻译与审计。
  - `compare.ts` + `ComparePage`：**`ahead_by` 是 head 比 base 多**，写反整页结论就反；`asPullFiles` 把 compare 的 `files` 转成 `PullFile` 复用 `DiffView`，折叠、400 行截断、二进制提示都不用再写；分支名的 `/` 逐段编码，`...` 分隔符原样保留。
  - `IssuePage`：关闭前弹「已完成 / 不计划修复」，对应 `state_reason` 的 `completed` / `not_planned`；PR 不弹（GitHub 的 PR 没有 not_planned 这一档），重新打开也不提原因。
  - `notifications.ts`：`getThreadSubscription` / `setThreadSubscription`。打开面板**必须先 GET 真实状态** —— 默认假定「已订阅」会把本来没订阅的人越点越错；取消订阅是 DELETE，204 也算成功。
  - 验收：`verify-150.py` 25 条（五页签不换行、发行版定位展开、对比统计与交换、关闭原因请求体、订阅 DELETE）。

- **v1.4.3**：语言占比条 —— 详情页四宫格下补一条彩条，前四门按字节铺开、其余合并「其它 N 种」；语言色表收成一份。
  - `api.ts`：`languages(owner, name)` 返回原始字节 `{ 语言: 字节 }`，百分比在界面侧算（排前几门、怎么合并是展示决策，不该写死在请求层）。
  - `cache.ts`：`/languages` 单独 5 分钟 TTL —— 这个端点要扫全树，但重命名一个文件也不会变多少。
  - `lang-share.ts`：**百分比总和必须是 100**。逐项 `round()` 会得到 33.3×3 = 99.9，用户会以为算错；改成以 0.1% 为单位取整，差额补到字节最多的一项。排序按字节降序、同字节按名字，否则对象键顺序随接口抖动，每次打开图例顺序都不同。
  - `lang-color.ts`：收敛 4 份重复表（原本 `RepoList` / `UserPage` 有 C / C# / Ruby / PHP / Vue / Svelte，`RepoDetailSheet` / `DashboardPage` 没有）。未知语言统一灰 `#8b949e`，**不按名字哈希出随机色** —— 那会让同一门未收录语言每次颜色都变。
  - `RepoDetailSheet`：`langs` 为 `null` 表示在取、`[]` 表示没有可识别语言（整块不出现）。失败不弹错，语言是补充信息。

  - **用户主页星标页签（同一版补的）**：之前只能看仓库，别人 star 过什么完全看不到（GitHub 个人主页本来就是仓库 / 星标两栏）。
  - `repo-admin.ts`：`userStarred(login, { self })`。**自己走 `/user/starred`、别人走 `/users/{login}/starred`** —— 后者即使带着令牌也只回公开仓库，自己的私有收藏会凭空少一截。
  - **同一个函数里两个坑**：`userRepos` / `userStarred` 的返回都要过 `normalizeRepo`。接口给的 `owner` 是 `{login, avatar_url}` 对象，直接写 `{r.owner}` 会抛 React #31「Objects are not valid as a React child」。这个 bug 一直藏着，因为仓库列表从没渲染过 owner；星标行为了区分同名仓库必须写 `owner/name`，一写就炸。
  - `users.ts`：`visibleStarredRepos` 的 `recent` **保持服务端顺序**（加星时间要额外 `application/vnd.github.star+json` 才给，为一行小字不值）；星标列表**不做 fork 过滤** —— 别人 star 一个 fork 也是他的选择，套「只看源仓库」会让人以为列表少了一截；名称排序按 `full_name`，不同 owner 同名仓库才有稳定顺序。
  - `UserPage`：懒加载（不点「星标」不发请求）、来回切页签不重拉、刷新只刷当前页签；组织账号不显示星标页签（GitHub 上也没有）；空列表说「还没 star 过仓库」，与「没有公开仓库」分开。
  - `cache.ts`：`/users/{login}/starred` 走 60 秒档，与 `/user/starred` 同档；**不要顺手把 `/users/{login}` 也拉长**。
  - 验收：`verify-userstar.py` 36 条（懒加载、两个端点、owner 前缀、三种排序、翻页去重、空/失败/组织降级、刷新只刷当前页签、无横向溢出）；语言占比条 `verify-langbar.py` 27 条，反向验证（上限 4 → 2）挂 4 条。

- **v1.4.2**：仓库详情补全 —— fork 来源与上游状态、star 名单、许可证/话题/主页、Watch 与创建时间、归档横幅、模板标。
  - `types.ts`：新增 `RepoRef`（full_name / owner / name / default_branch / stargazers_count / forks_count / pushed_at / private / archived）；`Repo` 补 `license` / `parent` / `source` / `network_count` / `subscribers_count` / `is_template`。
  - `repos.ts`：`normalizeRepo` 递归处理 `parent` / `source` —— **先把它们从 raw 里摘出来再展开**（`const { parent, source, ...rest } = raw`），否则完整对象会盖掉精简后的引用；owner 同样是对象，不拍平会渲染成 `[object Object]/ghx`。
  - `repo-meta.ts`：`forkStatusText`（四种状态说人话）、`forkNeedsSync`（只有落后才提醒，领先/一致/分叉但没落后都不提）、`licenseLabel`（`NOASSERTION` 当没有）、`dateOnly`、`forkOrigin`（parent 优先，只有 source 时标间接来源）。13 条单测。
  - `api.ts` 三个方法：`listStargazers`（**必须认证，未认证是 401 不是配额不足**）、`compareUpstream`（`basehead` 用 `上游owner:分支...自己:分支`，冒号不能编码、分支里的 `/` 逐段编码）、`latestRelease`（404 当「没发过版」返回 null，5xx 照抛 —— 别把故障说成没有）。
  - `StargazersSheet`：`per_page=40`、最多 3 页（120 人）；头像走 `avatarSources` 多源回退（`avatars.githubusercontent.com` 国内常整站不通），全挂退首字母；点人先 `closeSheetTo('none')` 再 `pushTo({ kind: 'user' })`，否则弹层盖住用户页。
  - `RepoDetailSheet`：Fork 行（落后时加 `behind` 换琥珀色）、`.det-meta` chips（模板 / 许可证 / 话题 / 主页只显示域名）、Star 数字改 `.stat-btn`（数字 + `›`）、`.det-subline`（Watch / 创建 / 复刻网络）、归档 `.det-banner`。
  - 隐性修复：`visibleUserRepos` 拿到非数组（304 缓存 null / 接口换结构）时 `[...list]` 会 `TypeError: list is not iterable`，整页被 Boundary 接住变成错误页；现在按空列表处理，并补了单测。
  - 验收：`verify-repometa.py` 27 条（含 compare 404 降级、名单 401 文案、点 Fork 自打开上游）。
- **v1.4.1**：看板下钻 —— 贡献日历点哪天看哪天、Star 排行可展开全量。
  - `stats.ts` 新增 `dayBreakdown(events, date, offsetMinutes)`：与 `contributionGrid` 同口径（提交按 `distinct_size`、`WatchEvent`/`FollowEvent` 不算、0 提交的 PushEvent 不计），输出按类型拆分 + 按仓库聚合（降序）。7 条单测，其中一条直接拿格子的 `count` 与明细的 `total` 对数。
  - `ContributionGrid` 每格变 `role=button`：点击选中、方向键左右一天/上下七天、roving tabindex（整图一个 Tab 位）、选中格 `aria-pressed`；明细 `.cgrid-day` 带 `aria-live=polite`。选中变化时 `useEffect` 把焦点搬到新格，但只在焦点本来就在图里时搬。
  - 新增 `DayDetail`：日期 + 星期 + 「今天」标 + 次数 + 提交/Issue/PR/其它拆分 + 当天仓库（全名，最多 5 个，可点进详情）。
  - Star 排行改用 `topRepos(repos, 'stars', 300)`，默认 5 条，标题右侧「全部 N 个 ›」展开；空态写明「还没有仓库被 star」；行改为显示全名。
  - 样式：`.cgrid` 上限 260 → 300、`touch-action: manipulation`、`.cgrid-cell:hover/.on/:focus-visible`、`.cgrid-day` 一族、`.section-title .linkbtn` 靠右。
  - 验收：`verify-dashdetail.py` 33 条（含「点格子零请求」「展开 5 → 8 行」「无 star 空态」）。回归：单测 1662 / 78 文件、`tsc -b`、`pnpm build`、NPE 红线、小窗 61、动效 17、键盘 19 全过。

- **v1.4.0**：安卓小窗显示兼容（纯 CSS + 一个 className）。
  - 根因：响应式只有 `(orientation: landscape)`，竖屏小窗漏在规则外，固定头部 128px 占掉 360×400 窗口的三分之一。
  - 新增 `@media (max-height: 520px)`：顶栏 6px 内边距、搜索 32px、分段 6px，头部降到 113px；底栏 58 → 50；弹层 92vh（≤400 时 96vh）；`.sheet-head` sticky + 16px 渐隐；`.sheet` 的 `padding-top` 必须归零（否则粘性头上方漏一条缝）。
  - 详情弹层头部补 `className="sheet-head"`，才能吃到 sticky 规则。
  - `:focus-visible` 从浏览器默认黑框换成品牌蓝。
  - 验收：`verify-smallwin.py` 61 条，反向验证（阈值改 100px）挂 23 条。真机自由窗口 / 分屏未测。

- 已知边界：发行版附件上传在 WebView 路线走不通（预检不放行 `Content-Type`），要传只能自写原生流式上传，本版未做；通知与 Watch 仅 classic 令牌；无密钥时 MyMemory 额度有限。

## 鸿蒙（HarmonyOS NEXT，ArkWeb 套壳，ArkTS 未编译）

**结论先说**：走的是**一个 `Web` 组件装 `dist/`，只桥 4 个原生能力的套壳路线**，不是 Capacitor 移植。
细节在 `docs/harmony.md`。**ArkTS 那半没有编译过** —— 沙箱里没有 HarmonyOS SDK / DevEco，
`hvigor` 跑不起来，所有 `.ets` 都是照 API 12 签名手写的，第一次在 DevEco 打开可能要微调。

### 为什么不能复用 Capacitor

Capacitor 7 的桥只建在两个宿主对象上：Android 的 `window.androidBridge`、iOS 的
`window.webkit.messageHandlers.bridge`。**ArkWeb 两个都没有**，官方也没有鸿蒙平台实现。
自己照抄那套 `callbackId + fromNative` 协议，等于把一个没公开文档、版本间改过的协议复制到
新平台，每次 Cap 升级都要跟一遍 —— 不划算。这个应用本来就是「一张网页 + 几个原生能力」，
Android 侧原生代码只有状态栏、下载、返回键几块，鸿蒙补的正好也是这几块。

### 平台判定：鸿蒙必须排第一

`src/lib/shell.ts` 是**唯一出处**（以前 `App.tsx`、`inapp-browser.ts`、`trends.ts` 各有一份，
多一个平台要改三遍，漏一处就是「某个按钮在鸿蒙上没反应」）。

| 顺序 | 判据 | 为什么必须在这个位置 |
|---|---|---|
| 1 | `window.__ghxHarmony` | ArkWeb 里 `Capacitor.getPlatform()` 返回 `web`（没有 androidBridge），放后面永远判不出来 |
| 2 | `window.ghxDesktop` | 桌面壳标记 |
| 3 | `Capacitor.getPlatform()` | Android / iOS |

`apkNative = isNativeShell() && !isHarmony()` —— 鸿蒙是真原生，但装的是 hap，
「检查更新 / 下载目录 / 安装包管理」这三处它用不上（下了也装不上），`native` 也不往
`ProfilePage` 传，改的时候别顺手加。

### 桥协议只有两条

```
JS → 原生   window.__ghxNative.call(id, plugin, method, argsJson)
原生 → JS   window.__ghxHarmonyResult(id, ok, payloadJson)
系统返回    window.__ghxHarmonyBack()
```

`id` 自增，前端 `Map<id, {resolve, reject, timer}>` 对上号；**8 秒超时 reject**（ArkWeb 的
`runJavaScript` 偶尔丢回调，不能让 Promise 永挂）；迟到结果按 `id` 丢弃，不串到下次调用。
前端 `src/lib/harmony.ts`（10 条单测：成功 / 失败 / 超时 / 并发 / 迟到 / 同步抛错 / 返回键）。

**剪贴板必须走桥**：ArkWeb 加载的是 `resource://rawfile`，不是安全上下文，
`navigator.clipboard` 在那里通常是 `undefined`，浏览器那两条兜底通道都不通。

### 同步脚本别偷懒做增量

`node scripts/sync-harmony.mjs` 是**整份替换** `rawfile/www`。增量拷贝会留下旧 chunk 名，
白屏时极难查。脚本另做四道校验 + 写 `build.json`（版本 / 提交 / 时间 —— 装到设备之后只能靠它认版本）。
`rawfile/www/*` 在 `.gitignore` 里，只留 `.gitkeep`。

## Windows 桌面版的三个界面缺陷（v1.9.1 修）

真壳脚本 `scripts/verify-desktop.py` 要 Electron 二进制；本轮二进制下载 TLS 失败，
**这个脚本没跑**，改用 `scripts/verify-desktop-ui.py`（Playwright 打 dist + 桌面标记）和
`scripts/test-shell.mjs`（15 项纯函数测试）覆盖。三处都是「在 Windows 上才显形」的：

| 缺陷 | 根因 | 修法 |
|---|---|---|
| 右键**没有菜单** | Electron 默认不弹 `context-menu` | `electron/shell.cjs` 出模板（可编辑→剪切/复制/粘贴/全选；只读有选中→复制；链接→在浏览器打开，**只认 http(s)**；空白→`[]` 直接不弹），`main.cjs` 里 `Menu.buildFromTemplate(...).popup()` |
| **最大化状态不记忆** | `close` 只存了 `getBounds()`；最大化窗口的 bounds 是全屏尺寸，重开是全屏普通窗口，按「还原」反而缩小 | `close` 存 `{ ...getBounds(), maximized: isMaximized() }`，`ready-to-show` 里补 `if (prev.maximized === true) w.maximize()` |
| Windows 常驻 **15px 滚动条**占布局 | 内容列按视口百分比算，左右被挤偏 | `html[data-desktop='1'] ::-webkit-scrollbar` 压到 10px 浮层（`border: 2px solid transparent` + `background-clip: content-box`）。**别改用 `scrollbar-width: thin`** —— 那个仍然占位，只是窄一点 |

另补 Ctrl+W 关窗。`restoreBounds(prev, workAreas)` 是纯函数：`MIN_W=400 / MIN_H=520`，
可见判定用闭区间 + 跨屏 `some`，损坏数据返回 `null` 交给 Electron 默认摆放。

## 下载线路：用户选了哪条就下哪条（v1.9.2 删掉了自动换线）

**这条是硬规则，别再"优化"回去。**

v1.8.0 加了「12 秒没数据自动换线路 + 应用内最多试三条 + 交给浏览器前先探活挑一条」，
出发点是"别让用户干等"，结果是三处翻车：

1. **替用户做了决定**：他点了 A 站，软件探活认为 A 不通，把 B 站的地址交出去了。
   下到的东西不是他要的站点，而且事后完全无法解释。
2. **看起来像坏了**：探活那几秒按钮处于 `probing`，而 `busy` 又不含这个状态，
   界面就是"点了没反应"。
3. **换线本身也要时间**：每次换都是一次新的建连 / 重定向，比老实等慢线路更慢。

现在（v1.9.2 起）的规则：

| 场景 | 行为 |
|---|---|
| 应用内下载 | **只下 `queue[0]` 这一条**，失败就报错停下（说清哪条、什么错、换一条再点） |
| 交给浏览器 | **直接 `openDownload(queue[0].url)`**，不探活、不预热、不换 |
| 超时 | 原生仍会超时，但只用来兜「连上了、一个字节也不回」；超时＝失败，**不换线** |

`queue[0]` 的排序仍然受测速影响（用户没手选时），但一旦进了 `start()`，就没有第二次选择。

**超时值**（`ChunkedFetch`）：`CONNECT_MS = 30s`、`READ_MS = 60s`、`STALL_MS = 60s`。
12 秒那版会把国内 8–15 秒的握手当成"线路死了"，这就是"明明能下却一直换站"的物理原因。

**已经删掉、别加回来的东西**：
- `resolveOuterUrl(...)` / `raceReachable` 的探活选线（函数已删除）；
- 面板一打开就"预热探路"的 effect；
- `phase === 'probing'` 这个阶段（现在只剩测速用的 `probing` 状态，含义不同）；
- 界面上"12 秒没数据会自动换线"的说明。

`src/lib/__tests__/download.test.ts` 末尾有一组「不再自动换线路」，**直接读
`DownloadSheet.tsx` 源码**（剥掉注释后）断言上面这些字样和 `slice(0, 3)` 不出现。
`scripts/verify-dlroute.py` 则从"实际跳转的 URL"验证只交出一条线路。

## 路由：每个 `Route.kind` 都必须落得到真页面（v1.9.3 补回 issues/pulls）

`Route` 是判别联合（`src/lib/routes.ts`），生成侧有两处：README 链接解析
（`mdlink.ts` 的 `routeForGithubPath`）和剪贴板 GitHub 地址解析（`clipboard-link.ts`）。
渲染侧只有一处：`App.tsx` 里那一串 `{route?.kind === 'x' && <Page/>}`。

**两边的总集合必须严格相等。** 生成侧多出来一个 kind，点下去就是整屏空白，
而且返回键要多按一次（那一层是空栈层，退掉它什么都没变，看着像"返回失灵"）。

已经踩过的坑：`github.com/o/r/issues` 与 `/pulls`。这两个不是独立页面 ——
`IssuesPage` / `PullsPage` 是 `RepoPage` 的页签内容，靠 `tab` 渲染。解析器却
老老实实返回了 `{ kind: 'issues' }` / `{ kind: 'pulls' }`，`App.tsx` 没有这两个分支，
于是"在自述里点 Issues 链接 → 白屏"。

修法不是给 App 加两个分支（那会多一层返回、多一份滚动位置），而是在进栈前归一：

```ts
// routes.ts
export function withListTab(r: Route): Route
// issues → { kind: 'repo', tab: 'issues' }；pulls → { kind: 'repo', tab: 'pulls' }
```

**三处必过**，少一处就漏一个白屏入口：

| 位置 | 为什么 |
|---|---|
| `pushTo` | 普通跳转 |
| `replaceTopTo` | 就地换页签 |
| `restorableStack(...).map(withListTab)` | 老存档里可能躺着 `kind: 'issues'`，恢复就是一开白屏（`account-pref.ts` 解码时也过一遍） |

`scripts/verify-routes.py` 把这三件事都钉住了：抽 `Route` 联合 → 抽 `App.tsx` 分支 →
抽两个解析器真正返回的 kind，再检查 `withListTab` 存在且被三处调用。
`routes.test.ts` 末尾的「防回流」组直接读 `App.tsx` 源码断言。

**新增一个 kind 时的清单**：`routes.ts` 加进联合 → `App.tsx` 加渲染分支（或加进
`withListTab`）→ `routeKey` / `routeLabel` 补 case（TS 的穷尽检查会提示）→
`account-pref.ts` 的 `ROUTE_KINDS` 白名单 → 跑 `verify-routes.py`。

## 输入法（IME）：所有「回车提交」的共同前提

真缺陷，CDP `imeSetComposition` 复现的：搜索页组词中按回车**直接发起搜索**，热门页边打边搜
把拼音前缀（`q=nihao`）也发出去。

判据在 `src/lib/ime.ts`，**三取并集**，少一条就会在某个 WebView 上漏：

```ts
e.isComposing === true                 // 标准
|| e.nativeEvent?.isComposing === true // React 合成事件把属性裹在 nativeEvent 上，直接读 e.isComposing 拿不到
|| e.keyCode === 229                   // 老 WebView 只有这个
```

五处回车全改成 `isCommitEnter(e)`：`UnlockScreen` / `SecretSheet` / `ReviewerSheet` /
`StarFolderSheet` / `SearchPage`。边打边搜的 `HotPage` 另加 `composing` ref 挡防抖，
`compositionend` 用 `composeTick` 补发一次 —— **只挡不补**会导致上屏后不发请求。

## AI（方案已定，未开工）

`docs/ai-plan.md`。一句话：**默认走本地执行器** —— AI 只输出封闭枚举里的「动作」，客户端校验 + 确认 + 用自己的令牌执行，令牌一步都不离开设备。破坏性动作（删仓库、改可见度、force push、合并 PR）压根不进枚举。

用户提的「环境变量代理」在 Worker 上成立，但有两个前提：工具必须是**有语义的白名单**（不能是 `gh_api(method, path, body)` 万能代理，那等于把令牌整个交出去）；并且要接受「令牌从本机搬到 Cloudflare」这个安全模型的改变，所以只能默认关闭。

## 手表适配（Wear OS / 安卓 11 起）

同一个应用跑手机与手表，不拆模块、不拆 applicationId。从 v1.5.3 起出两个包（完整版 / mini，
见下一节），**布局层完全共用**：手机布局一行没动，手表全部靠
`html[data-form^='watch']` 前缀的覆盖层（theme.css 末尾）与原生注入的一个属性。

**判定链（三处必须给同一个答案）**：

| 位置 | 职责 |
|---|---|
| `index.html` 内联脚本 | React 挂载前按视口猜「像不像手表」（≤340×400 且宽高比 0.68–1.45），命中打 `data-form="watch"`，避免首帧按手机布局渲染 |
| `src/lib/watch.ts` | `looksLikeWatch` / `watchFormOf` / `applyWatchForm`，阈值与内联脚本一字不差，有 11 条单测 |
| `WatchBridge.java` | `UiModeManager` 判 WATCH、`Configuration.isScreenRound()` 判圆屏，注入 `watch-round` / `watch-square`；非手表设备推 `phone` 纠正误判 |

原生注入点：`MainActivity.setupWindow` 四连推（300/900/2000/4000ms）、`onResume`、`GhxWebViewClient.onPageFinished`。
页面导航会丢掉 `<html>` 上的属性，所以补推必须 `force`。

**圆屏与方屏的差别只有一个变量**：`--watch-side`（圆屏 13vw，方屏 10px）。圆屏再额外抬高
`--watch-top`（6.5vh）与 `--watch-bottom`（12vh），让内容落在表盘内接区域内。

**手表上刻意做的取舍**（都是屏太小逼出来的，不是漏做）：

| 取舍 | 原因 |
|---|---|
| 列表不显示仓库描述 | 227px 宽下一句简介占三行，一行 99px，一屏连一条都放不下 |
| 顶栏、动作条可横向滑动 | 五个图标 + 完整账号名在 227px 里放不下；不隐藏功能，改成滑 |
| 弹层一律全屏 | 底部抽屉在手表上留一圈遮罩只会让内容更小 |
| 关掉毛玻璃、投影、氛围光、入场动画 | 手表 GPU 与电量撑不住，圆屏上也看不出玻璃边界 |
| 详情统计 2×2 | 四列时每格 40px，「Python」被截成「Pythc」 |

**手势（v1.5.10）**：圆屏没有实体返回键，底栏三个图标也只有 40px 宽，所以补了一层页面级手势。
判定在 `src/lib/swipe.ts`（纯函数，18 条单测），事件在 `src/ui/useWatchSwipe.ts`。

| 位置 | 右滑 | 左滑 |
|---|---|---|
| 主界面 | 上一个页签（第一个不动） | 下一个页签（最后一个不动） |
| 二级页面 / 弹层 | 返回上一层（与物理返回键同一套 `applyBack`） | 不动 —— 那是想滚内容 |

三个必须记住的实现约束：

1. **只能用 touch 事件，不能用 pointer**。默认 `touch-action` 会把横向手势交给原生滚动，
   Chromium 判定为滚动后直接发 `pointercancel`，`pointerup` 永远不来，手势结算不了。
   `touchmove` 用 `passive: false`，方向锁定为横向时立刻 `preventDefault()`。
2. **只在 `watchOn` 时挂载**。手机上左右滑是系统返回手势的地盘，套一层自家手势只会打架。
3. **横滚容器「还有余量就让路」**。筛选行、chips、代码块都是 `overflow-x: auto`：
   还能滚时手指归它，滚到边界再继续滑才接管。否则仓库主页顶部那条标签条会吞掉整个
   右滑返回（`.chipwrap` 占 168px 宽 × 一整行）。

手势成立后要吃掉紧随其后的一次 click（400ms 内），否则「右滑返回」会顺带把松手位置的仓库点开。

**切页动效（v1.6.2）**：`src/ui/slidePage.ts`，Web Animations API 播 200ms、±38px 位移 + 0.45 淡入，
方向跟页签索引差一致（下一个从右进、上一个从左进）。只手表播 —— 手机上每点一次底栏就甩一下
反而更吵；`data-motion='calm'` 与系统「减少动态效果」都不播。

**验收**：`xvfb-run -a python3 scripts/verify-watch.py`（227 圆屏 / 320 方屏 / 390 手机对照，31 条）；
头部与动效 `xvfb-run -a python3 scripts/verify-head.py`（20 条：折叠、展开、失焦收起、
三档不被挤出段外、动画方向与时长、calm 不播、手机对照）；
手势 `xvfb-run -a python3 scripts/verify-swipe.py`（16 条，CDP 投递真实触摸点）；
底栏让位 `xvfb-run -a python3 scripts/verify-dock.py`（14 条，含手机对照与 `pointer-events`）。
三个脚本都自带反证：关掉开关 / 删掉那条 margin 修复，对应用例必挂。
真机未验，见「现在到哪一步了」。

**纵向空间（v1.6.1–1.6.2）**：227px 圆屏的预算里，固定头部曾是 96px、底栏 34px 再加 27px 底部
安全区，一屏只剩 69px 内容（一行半）。这一轮不再继续压尺寸，改成**挪位置**：

| 控件 | 处理 | 效果 |
|---|---|---|
| 搜索 | 默认折叠成顶栏的放大镜，点开才占一整行（展开时顶掉筛选行） | 首屏固定区 96 → 74px |
| 筛选 | 与搜索一起挪进 `.page`，手机 `position: sticky` 保持钉住，手表 `static` 随列表滚走 | 滚起来后固定区 96 → 39px |
| 底栏 | 下滑时 `translateY` 移出表盘（`useWatchDock`），停手 0.7s 回来，回顶必显示 | 滚动中内容可视区 127 → 188px |

搜索入口放顶栏而不是筛选行：227px 里筛选三档每档 40px、加排序刚好占满，再塞一个
按钮就会把「公开 / 私有」挤出段外（按钮不会消失，而是溢出压住排序按钮，肉眼很难发现）。
另外那条给热门页写的 `html[data-form^='watch'] .seg { margin: … !important }` 会连列表页
一起改掉 —— 内联的 `margin: 0` 被 `!important` 压过，段宽少掉两个 13vw。

底栏只动 `transform`，**不能同时收 `padding-bottom`**：那会改 `scrollHeight`，浏览器把
`scrollTop` 往回钳，滚动方向被读成「向上」，底栏立刻弹回来，一来一回就是闪烁。
阈值用**累计位移**（10px）而不是单帧位移 —— 慢速滑动每帧只走 6px，按帧判永远够不到。

## 两个安装包（full / mini）

同一个 tag 出两个 APK。`applicationId`、`versionCode`、签名完全相同，手表与手机各装一个，
互为替代安装（直接覆盖，令牌与本地数据都不丢）。

| 包 | 文件名 | 体积 | 内容 |
|---|---|---|---|
| 完整版 | `ghx-X.Y.Z-debug.apk` | ~21 MB | 手机 / 手表通用，含 OPPO Sans |
| 手表版 | `ghx-X.Y.Z-mini-debug.apk` | ~4.4 MB | 不含内置字体，用系统字体 |

**体积差从哪来**：那 22 MB 的 TTF 压进 APK 后约 17 MB。mini 不打包它，剩下的只有
WebView 前端（1 MB）+ Capacitor 与 AndroidX 的 dex（约 3.4 MB）。

**怎么做的**（三处，缺一个 mini 就会白带字体）：

1. `src/styles/font.css` 是独立入口，由 `index.html` 里带 `data-ghx-font` 的 `<link>` 引入 ——
   字体不在 theme.css 里，vite 就不会在处理 `theme.css` 时把 TTF 一起 emit。
2. `vite.config.ts` 的 `editionPlugin`：`--mode mini` 时删掉那条 link（`transformIndexHtml`，
   `order: 'pre'`，赶在 vite 解析 link 之前），并给 `<html>` 打 `data-edition="mini"`；
   `generateBundle` 里再兜一道 —— 产物出现 `.ttf` 或 CSS 里还有字体引用，直接让构建失败。
3. `src/lib/edition.ts` 的 `EDITION` 由 `define` 编译成字面量 `'mini'`，前端据此
   （a）`font.ts` 强制系统字体、（b）设置页把字体开关换成一行说明、（c）更新检查选 mini 包。

**构建**：`pnpm build:mini`（CI 里在完整版打完之后跑，第二遍 gradle 是增量的，约 20 秒）。
本地出双包：先 `pnpm build && npx cap copy android && ./gradlew assembleDebug`，
再 `pnpm build:mini && npx cap copy android && ./gradlew assembleDebug` —— 第二遍会覆盖
`app-debug.apk`，所以第一遍的产物要先复制走（CI 里就是这么排的）。

**更新**：Release 同时挂两个 apk，`pickApk(assets, EDITION)` 按文件名里有没有 `-mini` 分流 ——
完整版忽略 mini，手表版优先 mini、缺失时回退完整版（宁可下大包，不能提示「没有安装包」）。
两包版本号永远同步，不存在「手表版落后一个版本」。

**别把 `@font-face` 挪回 theme.css**：mini 构建会直接失败。合并后的大 CSS 里没法把
22 MB 的 url 摘干净，与其事后改 CSS 对哈希，不如让构建当场红掉。

## 跨平台（Windows 已落地 Electron，iOS 未开工）

**v1.3.4 先用 Electron 把 Windows 版做出来了**，和 `docs/cross-platform.md` 里「桌面选 Tauri」的结论不一致，原因写在 ROADMAP 的 v1.3.4 段：Tauri 要 Rust 工具链、沙箱里没法把窗口真跑起来，Electron 能复用 dist 并当场截图验收，代价是 86 MB。前端只依赖 `window.ghxDesktop` 一个标记，将来换壳不用动业务代码。

原方案在 `docs/cross-platform.md`，三条结论先记住，别重复调研：

1. **iOS 用 Capacitor 7 iOS，桌面用 Tauri 2**。Capacitor 官方没有桌面平台，`@capacitor-community/electron` 停在 Cap 5/6。
2. **最低版本 iOS 15.4 / macOS 12**，正好卡在 `mask-composite` 进 Safari 的版本（MDN BCD：Safari 15.4）。低于它镜面环要么写 `-webkit-mask-composite: xor` 旁路，要么整条不画。
3. **玻璃不需要为 iOS 另调参数**。实测 Chromium 145 与 WebKit 26 在底栏上的区域均值差 ≤6.6，环的像素差 ≤2；唯一可见差异是 WebKit 文字抗锯齿更粗（单像素能差 70），所以判定用区域均值，别用单像素。

复跑对比：`pnpm build` → `npx vite preview --port 4199` → `xvfb-run -a python3 scripts/probe-webkit.py`。

## 详情面板的操作清单：三处必须对齐（v1.9.4 补回两条）

`DETAIL_ACTIONS`（白名单 + 默认顺序，`lib/action-order.ts`）、`ACTION_META`
（排序面板的名字与图标，`ui/RepoDetailSheet.tsx`）、`acts.xxx = action(...)`
（实现）是**三份独立清单**，任何一处漏了都不会报错：

| 漏在哪 | 界面上看到什么 |
|---|---|
| `acts.xxx` | 正常态直接不出现；排序态显示「当前仓库不可用」——像权限问题，其实是没实现 |
| `ACTION_META` | 排序态崩在 `meta.label` 上（白屏） |
| `DETAIL_ACTIONS` | 实现了也没人渲染，等于不存在 |

`__tests__/action-order.test.ts` 末尾三组断言把「id ↔ 实现 ↔ 名字」与「注释里的项数」都钉住了。

**补回来的两条，都是"曾经有、被换掉、换得不好"**：

| 动作 | 消亡史 | 为什么要有 |
|---|---|---|
| `browser` 在浏览器打开 | v0.5.3 起叫 `open`「打开仓库」 → **v1.1.0** 全站「打开网页」统一改「复制地址」时一并删掉（v1.3.8 的「在 GitHub App 中打开」填了这个空，但走 `github.com`） | 替代品走 `github.com`，而**这批用户打不开 github.com**。没装 GitHub App 的人于是没有任何「用浏览器看一眼」的路。现在它走 `repoPageUrl(mirror, …)`，站点的翻页能力由 mirrors 自己挑 |
| `clone` 复制克隆地址 | v0.5.3 有 → **v0.6.5** 换成「复制仓库地址」（commit `295b07d`） | 当时的理由是「App 里没终端，`.git` 地址没地方用」。真实用法是「手机上找到仓库，粘到电脑 / Termux 里 clone」。网页地址自己会补 `.git`，反过来要多一步手改 —— 两个都留 |

`scripts/verify-detailacts.py` 在真实浏览器里走一遍：15 个动作都在、点「在浏览器打开」
确实发起跳转、点「复制克隆地址」剪贴板拿到 `.git` 结尾的地址。

## 功能对账：怎么证明「一个没少」（v1.9.4 起的通用方法）

「这次改动有没有把老功能吞掉」不能靠印象，也不能靠把 79 个 tag 逐个 checkout 手点。
可复制的方法是：**在全部历史提交上抽结构化的标识，做集合差**，只对差出来的那几个
去人眼确认。

```bash
TAGS=$(git tag --sort=creatordate)
# 1) UI 中文文案：JSX 文本节点（>…<）与单引号字符串，只在 .tsx 里抽
for t in $TAGS; do git grep -o -P "(?<=>)[\x{4e00}-\x{9fa5}][^<>{}]{1,20}(?=<)" $t -- 'src/**/*.tsx'; done
# 2) 枚举成员：SheetName / Route.kind
git grep -h -o -P "kind: '\K[a-z-]+" $t -- src/lib/routes.ts | sort -u
# 3) 回调名：SettingsPage 的 props 列表
# 4) aria-label / DETAIL_ACTIONS / RepoDetailSheet 的 acts.xxx
```

**要一起抽的六样**（少了任何一样都会漏判）：

| 抽什么 | 代表 | 历史有、现在没有意味着 |
|---|---|---|
| UI 中文文案 | 按钮 / 标题 / toast | 入口被删或被改写 |
| `SheetName` 成员 | 弹层 | 某个弹层没人能打开了 |
| `Route.kind` 成员 | 页面 | 某个路由落不到页面（= 白屏，v1.9.3） |
| `SettingsPage` 回调 | 设置项 | 设置项消失 |
| `DETAIL_ACTIONS` / `acts.xxx` | 仓库详情动作 | 功能还在库里、按钮没了（v1.9.4） |
| `aria-label` | 顶栏图标按钮 | 图标按钮消失但**测试和用户都容易忽略**（本轮就是这么发现用户页少了一个按钮的） |

**差出来的每一条都要给出「消亡史」**（哪个版本、被什么换掉、换掉的理由今天还成不成立），
不能只报「少了」—— 有些是有意删的，有些是改名，有些是真丢了。本轮 79 个 tag 的结论：

- 真丢了并已补回：`issues`/`pulls` 白屏、详情面板 `browser` / `clone`、用户页「在浏览器打开主页」
- 改名：`onUpdateHint` → `onUpdateMode`；「关于」从设置移到「我的 · 版本」
- 有意删、不补：自动换线路（用户要求）、「正在选择线路…」文案、内置加速站列表

本轮（v1.9.4）实跑的集合差数字，可直接用来复核有没有退化：

| 项 | 历史并集 | 当前 | 历史有现在没有 |
|---|---|---|---|
| `Route.kind` | 24 | 24 | 0 |
| `SheetName` | 26 | 26 | 0 |
| 详情动作 key（`action('x'` / `acts.x`） | 15 | 15 | 0（`open` 改名 `browser`，不是丢） |
| `aria-label` | 49 | 49 | 0 |
| `DETAIL_ACTIONS` | 13 | 15 | 0（`browser` / `clone` 是补回来的） |
| UI 中文文案 | 466 | 452 | 16，全部可解释 |

那 16 条：`12 秒没数据会自动换线`（v1.9.2 有意删）、`komi-store 精选 · 点开装 APK`（v0.9.4 把商店从榜单流收进顶栏）、`Star 排行`（正则误判 —— 文案后面紧跟 `{starList.length > …}` 的 JSX 表达式，实际还在），其余是 `C++` / `Enter` / `72%` 这类被同一条正则顺带抓到的 CSS 与英文，不是 UI 文案。

**这个方法的盲区**：只抽得到「名字」，抽不到「语义反了」。`openHomepage` 名字一直在、
类型一直对，实际只复制不打开 —— 集合差看不出来，只有行为门禁（`verify-*.py` 点一下看
真的跳没跳）能拦住。所以集合差 + 行为断言两样都要，缺一都会假绿。
