# ghx 交接文档

> **项目已于 2026-12-11 停止维护，代码停在 2.0.1（预发布），最后稳定版 2.0.0。** 本文件保留为历史交接记录，供仍想自行构建或复刻的人参考；公告见 [NOTICE.md](../NOTICE.md)。
>
> **适用版本 v1.9.9**（2026-12-11 整理）。读者：接手这个项目的人或新模型——手上只有这个仓库，没有历史对话。
>
> 本文件是**现场恢复手册 + 状态快照**。设计细节看 [`AGENTS.md`](../AGENTS.md)，行为守则看 [`RULES.md`](../RULES.md)，待办看 [`ROADMAP.md`](../ROADMAP.md)。

---

## 1. 它是什么

安卓上的 GitHub 客户端，包名 `dev.zjkl.ghx`。纯前端直连 `api.github.com`：**没有后端、没有账号体系、没有遥测**。

存在的理由很具体：用户经常打不开 `github.com`，但 API 通常还通——所以界面全部自己渲染，不套 WebView 网页。

技术栈：Capacitor 7 + React 19 + TypeScript + Vite。**没有 router、没有状态库、没有 markdown 库**，路由栈、Markdown 解析、玻璃视觉全部手写。

规模参考：`src/` 约 5.3 万行 TS/TSX，65 个 UI 组件，`theme.css` 6800 余行。

---

## 2. 新沙箱恢复现场

### 2.1 拉代码

```bash
git clone https://github.com/zjkl0330/ghx.git && cd ghx
```

`main` 应为 `cc3bad1`（docs(门面): 截图、README 与官网统一换成浅色）。**不用记这个哈希**：拉完 `git log --oneline -1` 看第一行时间戳是不是新的就够；哈希写成常量必然过期，这一行已经错过三次。

远端仓库同时装着三样「换沙箱后不必再找」的东西，`git clone` 下来就齐了：

| 东西 | 位置 | 数量 |
|---|---|---|
| 交接 / 规则 / 功能台账 | `AGENTS.md`、`RULES.md`、`FEATURES.md`、`ROADMAP.md`、`docs/*.md` | 14 个 md |
| 浏览器验收脚本 | `scripts/verify-*.py` | 107 个 |
| 门面图 | `docs/screenshots/*.png`、`site/assets/shots/*.webp` | 12 + 3 |

门面图由 `xvfb-run -a python3 scripts/shots.py` 一次重出（浅色、有头 Chromium、mock 数据），改完界面要重出的话不用手搓。

若 `github.com` 的 git 传输报 `GnuTLS recv error (-110)`，见 §7.1；镜像 `gh.zjkl0330.dpdns.org` 的 git 端点要认证（401），**不要指望它拉代码**。

### 2.2 装依赖

```bash
pnpm install --frozen-lockfile
```

Node 22 / pnpm 10，与 CI 一致（lockfile 是 pnpm 生成的）。

### 2.3 恢复签名（**最关键的一步，做错会静默出废包**）

签名材料**故意不在仓库里**，`.gitignore` 明确挡住：

```
*.jks
keystore/
android/keystore.properties
```

新沙箱里没有它们。缺了会怎样：`android/app/build.gradle` 里 `hasGhxSigning` 为 false 时，debug 构建退回 runner 自带的临时 debug 密钥——**包能装，但签名指纹不是 `fd6a8ea4…`**。用户覆盖安装会报「签名不一致」，只能卸载重装，代价是本地令牌、审计日志、缓存全丢。

需要恢复两个东西：

**① 密钥库** `keystore/ghx-release.jks`（约 2.6 KB，别名 `ghx`）

只能从私有备份取回，或从 GitHub Secrets 的 `GHX_KEYSTORE_BASE64` 解出来：

```bash
mkdir -p keystore
echo "$GHX_KEYSTORE_BASE64" | base64 -d > keystore/ghx-release.jks
```

**② 签名配置** 二选一：

- 文件方式 `android/keystore.properties`（内容含口令，**不要提交**）：

```properties
storeFile=/绝对路径/ghx/keystore/ghx-release.jks
storePassword=<GitHub Secrets: GHX_KEYSTORE_PASSWORD>
keyAlias=ghx
keyPassword=<GitHub Secrets: GHX_KEY_PASSWORD>
```

- 环境变量方式（更适合一次性构建）：

```bash
export GHX_KEYSTORE_PATH=/绝对路径/ghx/keystore/ghx-release.jks
export GHX_KEYSTORE_PASSWORD=...
export GHX_KEY_ALIAS=ghx
export GHX_KEY_PASSWORD=...
```

**验证指纹必须等于**（CI 里硬编码同一条，不符会直接失败）：

```
fd6a8ea4445b0ada2c06065f38e9c8ea011df02c1eb484abd5ab6824c79eb2de
```

```bash
/opt/android-sdk/build-tools/35.0.0/apksigner verify --print-certs \
  android/app/build/outputs/apk/debug/app-debug.apk | grep SHA-256
```

### 2.4 指向 SDK

`android/local.properties`（同样被忽略，需手建）：

```properties
sdk.dir=/opt/android-sdk
```

### 2.5 自检（五分钟内能跑完）

| 检查 | 命令 | 期望 |
|---|---|---|
| 类型 | `npx tsc -b` | 无输出。**必须用 `-b`**，`tsc --noEmit` 对 project references 是空跑 |
| 单测 | `npx vitest run` | `1497 passed (68 files)` |
| NPE 红线 | `python3 scripts/check-npe-guards.py` | 9 条 PASS |
| 前端构建 | `pnpm build` | 出 `dist/` |
| 签名 | 见 2.3 | 指纹 `fd6a8ea4…` |

---

## 3. 工具链（本机实测，2026-11-25）

| 组件 | 版本 / 路径 | 备注 |
|---|---|---|
| Node | v22.13.1 | 系统自带 |
| pnpm | 10.28.2 | |
| JDK | 21.0.2，`/opt/jdk-21.0.2` | Capacitor 7 硬要求 21 |
| Gradle | 8.11.1，`/opt/gradle-8.11.1/bin/gradle` | 直接调二进制，不走 wrapper |
| Android SDK | `/opt/android-sdk` | platform `android-35`，build-tools `35.0.0`（另有 34.0.0） |
| Python | 3.11 | `playwright 1.58` + `pillow`，验证脚本用 |
| 显示 | `xvfb-run` | 浏览器验证必须**有头** |

`xvfb-run` 不能省：headless 下 Chromium 不渲染 `backdrop-filter`，玻璃会被拍成一块色板，脚本的像素方差断言必然误判。

**没有模拟器、没有 `/dev/kvm`、没有 adb。** 见 §10。

---

## 4. 常用命令

```bash
cd /workspace/ghx

npx tsc -b                      # 类型检查
npx vitest run                  # 单测（2235 条 / 110 文件，全绿约 9 秒）
python3 scripts/verify-features-doc.py   # FEATURES.md 里的路由 / 弹层 / 详情动作清单与代码是否仍一致
pnpm build                      # tsc -b && vite build → dist/
npx vite preview --port 4173    # 端口必须 4173，97 个验证脚本里硬编码了它

xvfb-run -a python3 scripts/verify-features.py    # 功能入口盘点
xvfb-run -a python3 scripts/shots.py              # 重出 README / 官网门面图（12 png + 3 webp，浅色）
bash scripts/test-chunked.sh                      # 原生纯 Java 逻辑（89 条断言，不需要模拟器）
```

**107 个 `verify-*.py` 怎么一口气跑完**（换沙箱后第一次开工值得全跑一遍摸底线，约 29 分钟）：

```bash
cd /workspace/ghx && pnpm build && (npx vite preview --port 4173 &) && sleep 3
for f in scripts/verify-*.py; do
  timeout 300 xvfb-run -a python3 "$f" > "/tmp/vlog-$(basename "$f").txt" 2>&1 \
    && echo "PASS $(basename "$f")" || echo "FAIL $(basename "$f")"
done
```

本沙箱实测 **99 过 / 8 挂**，8 挂全部是环境缺件，与本批改动无关（CI 也不跑这些）：

| 脚本 | 挂的原因 | 怎么补 |
|---|---|---|
| `verify-backtotop` `verify-backup` `verify-comments-paging` `verify-multiaccount` `verify-privateimg` `verify-secrets` `verify-timeline` | 脚本第一个 `if` 就写「缺少 GHX_TOKEN」，直接 `return 2` | 给一个真令牌：`GHX_TOKEN=ghp_xxx xvfb-run -a python3 scripts/verify-backup.py` |
| `verify-desktop` | `FileNotFoundError: node_modules/electron/dist/electron` | `pnpm add -D electron@33` 会触发下载；沙箱里没装过，桌面壳只能用 CI 的 windows runner 验 |

单跑某个脚本时先确认预览服务在 4173 上（`curl -sI localhost:4173`），否则报 `connection refused`，很容易被误当成代码坏了。

打 APK：

```bash
npx cap sync android
cd android
JAVA_HOME=/opt/jdk-21.0.2 /opt/gradle-8.11.1/bin/gradle assembleDebug --no-daemon
# 产物 app/build/outputs/apk/debug/app-debug.apk（约 20.6 MiB）
```

---

## 5. 验收闸门（2026-12-11 在本批代码上重跑的结果）

| 闸门 | 命令 | 结果 |
|---|---|---|
| 单元测试 | `npx vitest run` | **2235 通过 / 110 文件** |
| 类型检查 | `npx tsc -b` | 通过 |
| 构建 | `pnpm build` | 通过（`index-*.js` 1022 kB / gzip 322 kB，超 500 kB 的告警是历史包袱，不影响产物） |
| 文档一致性 | `scripts/verify-features-doc.py` | 通过：路由 25 · 弹层 28 · 详情动作 16，§4 的动作顺序与 `DETAIL_ACTIONS` 逐项相同 |
| 全量浏览器验收 | 107 个 `scripts/verify-*.py` | **99 过 / 8 挂**，8 挂全是环境缺件（缺 `GHX_TOKEN` 或没装 electron），见 §4 |
| NPE 红线 | `scripts/check-npe-guards.py` | **9 条全过**（Context 先装、用处处判空、插件方法不外抛） |
| 原生下载接线 | `scripts/check-download-native.py --apk …` | **77 条全过** |
| 原生纯逻辑 | `scripts/test-chunked.sh` | **89 条全过**（分片 / 通知文案） |
| 功能盘点 | `scripts/verify-features.py` | **77 项全过**：底栏 3、仓库页 11、批量 3、我的 10、设置 7、外观/翻译 8、底栏页签 2、热门 7、商店 3、星标 2、详情 11、搜索 6、通知 1、看板 2、Gist 1 |
| 玻璃视觉 | `scripts/verify-glass.py` | 四项指标 + 像素方差，全过 |
| APK 商店 | `scripts/verify-apkstore.py` | 10 项全过（单列 / 平台筛选 / 头像回退 / 返回键） |
| 私有仓库图片 | `GHX_TOKEN=… scripts/verify-privateimg.py` | 走令牌通道后 `blob:` 图真的解码（真私有仓库、真令牌） |
| Issue/PR 动态 | `GHX_TOKEN=… scripts/verify-timeline.py` | Issue 3 条动态、PR 对话区 6 条动态 + 1 条评论 + 评论框 |
| 星标文件夹 | `scripts/verify-starfolders.py` | 建组 → 归类 → 筛选 → 改名 → 删除 6 步全过，含返回键只收面板 |
| 详情操作排序 | `scripts/verify-actionorder.py` | 上移生效、首尾禁用、重开持久化、恢复默认，6 步全过 |
| 下载面板几何 | `scripts/verify-dlsheet.py` | 注入 17 条线路后按钮仍在 792–830px，线路表内滚 285/900 |
| 回到顶部 + 三榜 | `GHX_TOKEN=… scripts/verify-backtotop.py` | 今日/本周/本月各 30 条；按钮出现 → 点后 scrollTop=0 → 换页签收起 |
| 评论分页 | `GHX_TOKEN=… scripts/verify-comments-paging.py` | 首屏 54 条（该 Issue 最后一页）+「加载更早」→ 154 条，旧的插在上面 |
| 备份 / 恢复 | `GHX_TOKEN=… scripts/verify-backup.py` | 文件名 `ghx-backup-zjkl0330-20261128-1855.json`；空密码被拦；文件 1545 B 内无明文令牌；错密码拒绝；覆盖恢复后 `ghx.theme` 从 dark 变回 light，重载后仍登录 |
| 主 / 副密钥 | `GHX_TOKEN=… scripts/verify-secrets.py` | 副密钥保存后直接显示明文；主密钥解锁前不可见；设查看密码后显示；重开面板又遮住；错密码拒绝、对密码再显示 |
| 多账号隔离 | `GHX_TOKEN=… scripts/verify-multiaccount.py` | 主账号 44 仓库 / 39 星标；切到坏令牌账号后两页都为空且提示「令牌无效或已被吊销」；切回后数据恢复 |
| 热门翻页与搜索记录 | `scripts/verify-hotmore.py` | 22 条全过：30→60→90→95 逐页追加、切页签回来仍是 90 条、到底后按钮消失、回车记一条、逐字输入不记、点历史项重搜、清空 |
| 返回层级 | `scripts/verify-layerback.py` | 37 条全过：商店→详情→回商店；详情 A→复刻→详情 B→复刻→详情 A→商店；编辑态、Issue 筛选、密钥闸门都是「第一下只退内层」；退回后商店的搜索词与滚动位置、复刻列表、Issues 筛选条件都还在 |
| 底栏融球 | `scripts/verify-metaball.py` | 29 条全过：SVG 场接上（filter 引用、整层统一透明度）；静止时块宽高各内缩 2px、中心对齐按钮 <1.2px；切换中途出现窄于 75% 的中间态（真被捏了，不是平移），时长 300~600ms、帧间隔 <60ms；动画期 `data-goo=moving` 且 `::before` 透明，落位后复原；精简动效不播动画；dock 模式仍对齐；浅色下块仍贴合；无 JS 异常。反向验证过：把 `canAnim` 置假，5 条必挂 |
| 个人页翻译 + 仓库操作 | `scripts/verify-userpage.py` | 13 条全过：个人页仓库行出译文与「译」标；点仓库进主页；简介翻译；「操作」打开面板（Star / 自述 / 发行版 / ZIP）；他人仓库隐藏编辑与删除并给出权限提示；自己仓库保留管理项；关面板不跳页 |
| 现场恢复落点 | `scripts/verify-restore.py` | 8 条全过：进「我的」→ 切走 → 切回，落在仓库列表；落盘 `routeStack` 无 profile/settings/tokens/audit；老存档（含 profile）重载也不撞回；仓库现场仍恢复。反向验证过：`restorableStack` 改回恒等后「切回主账号」必挂 |
| 弹层键盘让位 | `scripts/verify-keyboard.py` | 19 条全过：原生 `--inset-ime=320` 时弹层底边贴键盘上沿、密码框底边落在键盘上方、顶部不出屏、`max-height` 同步收缩；只有 `--vv-ime` 时同样抬高；两条同时存在取 max 不叠加；收起后 `--kb` 归零、`data-ime` / `data-vv-ime` 都撤掉。反向验证过：`.sheet { bottom: 0 }` 时 5 条必挂 |
| 列表区不横拖 | `scripts/verify-hotpan.py` | 18 条全过：热门页 `.page` 的 `overflow-x` 是 `hidden`、`scrollWidth == clientWidth`、强制 `scrollLeft=9999` 仍为 0；触摸横拖 120px 后首行左边缘不动；「加载更多」左右各 16px、宽 = 视口 − 32px；语言条仍能横滑且不带动 `.page`；仓库 / 星标 / 搜索态同样不可横滚。反向验证过：去掉 `overflow-x: hidden` 并恢复按钮 margin，9 条必挂（422 vs 390、可滚 32px、按钮右边缘 406） |
| 云盘直存直取 | `scripts/verify-dav.py` | 21 条全过（自带 `scripts/dav-mock.py`）：未配置时按钮把人带到表单；应用密码错提示「账号或应用密码不对」；目录不存在自动 MKCOL 后连上；「直接存到云盘」在 mock 目录落出 `ghx-backup-*.json` 且 >500B；云端列表带时间/大小；点行进恢复摘要、输密码后写回本机；删除后远端文件消失、列表回空。反向验证过：关掉 MKCOL 兜底，配置页 4 条必挂 |
| 返回不丢现场 | `scripts/verify-backcontext.py` | 18 条全过：热门搜索 → 详情 → 仓库主页 → 返回后标题仍是「搜索」、搜索词与结果都在、没有重复发搜索请求；星标搜索词保留；全局搜索页的结果保留；商店 → 应用 → 仓库主页 → 返回回到商店（再退一层是热门）；对照组：切页签回热门榜、从列表进的详情退回来不弹详情。反向验证过：热门改回 `useState` 挂 3 条，不记来源弹层挂 3 条 |
| 看板下钻 | `scripts/verify-dashdetail.py` | 33 条全过：日历默认选中今天且明细显示「4 次 / 提交 3 / Issue 1 / 仓库全名」；点前天格子明细换天、选中描边仍只有一个；点空格子写「无活动」并说明原因；方向键 ← → ↑ ↓ 四向与 roving tabindex（整图一个 Tab 位）；明细里点仓库打开详情、返回仍在看板；点格子零请求；Star 排行 5 行 → 展开 8 行（降序、全名、末位是最少的）→ 收起回 5 行；star 全 0 时写「还没有被 star」；无横向溢出、无脚本异常 |
| 小窗显示兼容 | `scripts/verify-smallwin.py` | 61 条全过：五个小窗尺寸（360×400 / 320×360 / 640×360 / 800×420 / 411×450）各 11 条 —— 无横向溢出、固定头部 ≤115px、底栏 50px（横屏 46px）、列表能滚到底、弹层不越顶且顶部仍露 ≥8px 遮罩、头部 sticky、打开时在视口内、滚到底后关闭按钮完全可点、真点一下能收起；正常竖屏 390×844 三条不受影响（头部仍 128px、底栏仍 58px、弹层不吸附）；320×360 下设置页与数据看板都不横向溢出。反向验证过：把 `max-height: 520px` 改成 `100px`（等效关闭）后挂 **23 条** |
| 仓库详情补全 | `scripts/verify-repometa.py` | 27 条全过：普通仓库不显示 Fork 行；许可证 MIT / 话题 / 主页域名在非编辑态可见；模板仓库有标记；归档仓库有「只能读」横幅；fork 仓库显示「Fork 自 up/upstream」+「落后上游 3 个提交」+「上游最新 v2.1.0」且整行琥珀色；Star 数字是可点按钮（aria-label 带人数）；名单 3 行、含人名与「组织」标；点名单里的人会离开弹层进用户页；名单 401 时说明「必须带令牌」；compare 404 时这一行仍在、降级成「无法与上游比较」且不再标琥珀色；点「Fork 自」能打开上游详情、上游自己没有第二层 Fork 行；无横向溢出、无脚本异常 |
| 语言占比条 | `scripts/verify-langbar.py` | 27 条全过：六门语言画出 5 段（前四门 + 「其它 2 种」），图例写清 60 / 24 / 9 / 5 / 2%；各段宽度之和等于轨道宽度（±2px）；TypeScript 用 linguist 蓝 `rgb(49,120,198)`、Rust 用褐 `rgb(222,165,132)`、未收录语言用灰 `rgb(139,148,158)`；单语言一段占满写 100%；没有语言的仓库整块不出现；接口 500 时既不显示也不弹错误；同一仓库关掉再开只打一次 `/languages`（命中 5 分钟缓存）；轨道高 7px、外层圆角 4px、读屏 aria-label 含完整占比、无横向溢出、无脚本异常。反向验证过：把上限从 4 改成 2 后挂 **4 条** |
| 界面动效 | `scripts/verify-motion.py` | 17 条全过：切页签 `.page` 在播 `page-in`；前 6 行 delay 按 16ms 递进、第 7 行起封顶；弹层开口瞬间 `sheet-up` + `mask-in`、起点确有位移；落定后 `transform: none`（不变成 containing block）；关掉再开动画重播；列表还在入场时点一下也能进详情；精简模式时长 ≤0.001s 且 delay 归零；系统 reduce 下整页/列表/弹层全不播且弹层直出终态；**有动效与无动效两种上下文里行坐标完全一致**。反向验证过：抽掉 `.page` / `.sheet` 动画与整块 delay 后挂 5 条 |
| 跳转 GitHub App | `scripts/verify-github-app.py` | 11 条全过：详情里有「在 GitHub App 中打开」且排在「复制仓库地址」后；副标题对网页端与桌面端说实话；点击新开 `https://github.com/zjkl0330/ghx`、App 自身不被导航走、回执写「已交给系统」；桌面壳回执写「已用浏览器打开」。反向验证过：`hasGithubApp()` 恒真时桌面端 2 条必挂 |
| 桌面云盘通道 | `scripts/verify-desktop.py` | 追加 3 条：preload 暴露 `davRequest`；经主进程 `net.fetch` 发 PROPFIND 到本地 mock 得 207（跨域不被拦）；`file://` 地址被主进程拒绝 |
| Windows 桌面壳 | `scripts/verify-desktop.py` | 14 条全过：CDP 连上真实窗口；url 是 `http://127.0.0.1:<随机端口>/` 而不是 `file://`；1100×780 内容区 ≥900×620；`window.ghxDesktop.desktop === true`；页面拿不到 `require` / `process`；`/..%2f..%2fpackage.json` 回 403、首页 200 text/html；无 pageerror |

`scripts/` 下共 **116 个** `.py`，其中 `verify-*.py` **107 个**，覆盖归档、批量、复制、下载、下载历史、分片、字体、游客模式、Markdown、镜像恢复、通知、溢出、发版说明、测速、目录、翻译保活、链接、更新、返回键、星标文件夹、操作排序、下载面板几何、备份、主副密钥、多账号隔离、看板下钻、门面截图等。

**诚实说明**：本批（v1.4.3）重跑了单元测试（1692 / 80 文件）、类型检查、构建、NPE 红线、小窗兼容（61/61）、界面动效（17/17）、键盘让位（19/19）、功能盘点（仓库详情 12/12）、看板下钻（33/33）、仓库详情补全（27/27），新增语言占比（27/27，反向验证挂 4 条）。`verify-backcontext.py` 仍挂在「APK 商店」入口（`raw.githubusercontent.com` 不通，与本批改动无关，stash 对照验过）。改动涉及 `RepoDetailSheet`、`api.ts` 一个方法、`cache.ts` 一条 TTL，以及把 `RepoList` / `UserPage` / `DashboardPage` 里的语言色表换成 `lib/lang-color.ts`。
**这轮没跑成的三项**：`verify-layerback.py`（37 条里第 6 条「商店列表能滚起来」）、`verify-backkey.py`、`verify-apkstore.py` —— 它们都要点开「APK 商店」入口，而入口的显隐条件是 `storeDone && store !== null`，目录取自 `raw.githubusercontent.com/komi-store/...`。沙箱这会儿 `raw.githubusercontent.com` 不通（`curl` 15s 超时），入口不渲染，脚本在 `wait_for_selector('button[aria-label="APK 商店"]')` 处超时。**不是改动引起的**：把 `theme.css` 与 `RepoDetailSheet.tsx` 的改动 stash 掉、重新构建、跑同一个探针，同样只有「刷新」一个按钮。`verify-backtotop.py` 仍需要真实 `GHX_TOKEN`。上一批（v1.3.9）验过的云盘 21/21、桌面壳 17/17 这批没回头复跑 —— 改动只在看板页与 `theme.css` 的独立小节。
**v1.3.7 修了 1.3.6 的一个隐患**：`plugins.CapacitorHttp.enabled` 会让 WebView 接管所有 http(s) 请求（见 `WebViewLocalServer.shouldInterceptRequest`），GitHub 的 `Link` 分页、ETag、ZIP 流都会被转到原生。已改为只显式调 `CapacitorHttp.request()`，配置里不再有 `plugins` 段。

**tag 注解里别再手写 APK 文件名**：v1.3.9 的注解写成 `ghx-1.3.9.apk`，实际资产叫 `ghx-1.3.9-debug.apk`（`debug` 只是 gradle 变体，签名是 release keystore 的，CI 用 `apksigner verify` + 指纹断言守着）。正文已用 `PATCH /releases/{id}` 修正；注解本身已发布，不改写 tag。下次直接写 `ghx-<ver>-debug.apk`，或只写「见下方资产」。

**没验到的**：v1.4.3 的语言占比条只在 Chromium 里用 mock 语言数据量过宽度与颜色。真机上要看两点：① 段数多（5 段）时 1px 的 `minWidth` 在低 DPI 屏上会不会被抹成 0，导致最后那门语言在视觉上消失；② 详情页一进来就连发 `isStarred` + `languages`（+ fork 仓库的 compare / latest）四个请求，弱网下列表里连点两个仓库会不会因为缓存键不同而排队。另外 `/languages` 对超大仓库（几十万文件）响应本身要 1-2 秒，这时彩条位置会先空一块再出现 —— 这是占位缺失，不是抖动，但真机上第一次打开会觉得「少了个东西」。v1.4.2 的 star 名单只在 Chromium 里用 mock 数据翻过 3 页。真机上要看两件事：① 一屏 40 个头像（`avatars.githubusercontent.com` 在多源回退里逐个试）首次打开会不会白一片；② 名单底部「再加载」在小窗里是否还在可点范围内。上游对比用的是 compare API，**私有上游**（fork 了别人的私有仓库）在令牌只有 `public_repo` 时会 404，界面降级成「无法与上游比较」—— 这是有意的降级，不是漏判，但真机上值得确认一次文案是否误导。另外 `parent` 是否随列表接口返回取决于 GitHub，若某次没带，「Fork 自」这一行就不出现（打开详情时按名字补拉一次的逻辑只在 App 侧按 full_name 打开上游时生效，详情首屏不做二次请求）。v1.4.1 的日历格子只在 Chromium（headful、390×844）里点过与按过方向键。真机上有两点要确认：① 单格触控面积约 20px（300px 宽的图 / 13 列），手指点相邻两天的边界格会不会点错；② 安卓 WebView 里 SVG `<rect>` 点击后能否拿到焦点（方向键在手机上不常用，但外接键盘/读屏用户依赖它）。明细贴在格子下方，选中后 `scrollIntoView({ block: 'nearest' })` 会把它带进视口（已经在视口内就不动）；用的是 `behavior: 'auto'` 而不是平滑滚动 —— 用户关了动效时不该还有东西在动。真机上要感受的是手感：连着点相邻格子时页面会不会小幅抽动，以及明细本身较高（仓库多）时 `nearest` 只露出顶部够不够。v1.4.0 的小窗兼容只在 Chromium 里改 viewport 模拟（390×844 之外的五个尺寸），**没在真机的自由窗口 / 分屏里跑过**。三个地方得真机确认：① 小窗里 `--inset-top` 还会不会保持全屏时的值（`WindowInsetsCompat` 监听在，但 freeform 下状态栏 insets 可能不变，顶部会多留一截）；② 键盘在小窗里（窗口高 400 + 键盘 250）时 `--kb` 与 92vh 的叠加会不会把弹层压得只剩一条；③ 分屏拖分隔条连续改变高度时，媒体查询在 520 边界来回跳会不会闪。上一批遗留：v1.3.9 的动效只在 Chromium（Linux、390×844、headful）里量过「动画名 / delay / 落定后 transform」。安卓 WebView 上的实际帧率没测 —— 低端机上「30 行同时入场」是否掉帧、玻璃底栏 + 弹层 transform 同时跑会不会卡，得真机看；系统「减少动态效果」在安卓上的映射依赖 WebView 对 `prefers-reduced-motion` 的支持（Chromium 内核支持，但部分定制 ROM 的开关未必透传）。更早遗留：v1.3.8 的「在 GitHub App 中打开」只在浏览器里验到「点开的是对的 github.com 地址、App 不被导航走」。原生那一跳依赖 Capacitor 的 `Bridge.launchIntent()`（非本站导航一律 `ACTION_VIEW`），沙箱没有安卓设备，没在真机上确认过 GitHub App 是否接住 App Links；系统里没装 GitHub App 时会落回默认浏览器，这一点由系统行为兜底。更早遗留：安卓上的 CapacitorHttp 通道只确认了插件在 `Bridge.registerAllPlugins()` 里无条件注册、`request()` 不读 enabled，PROPFIND 与 MKCOL 没在真机上跑过；真机首测请优先看「测试连接」这一步。
**返回现场只保「看什么」，不保「看到哪」**：热门搜索退回来会停在第 1 页（重新搜一次，结果来自缓存），列表与 Issue 的滚动位置还没恢复；通知页的「只看未读」、个人页的仓库排序仍在重挂载时复位。这几处是同一类（路由层卸载），要补就照 `useKeptState` 的写法加键。
v1.3.4 的键盘让位与桌面壳、v1.3.3 的融球（29/29）、v1.3.2 的个人页翻译（13/13）、v1.3.1 的现场恢复（8/8）在各自批次验过。
桌面 exe 由 CI 的 `windows-latest` 打（Linux 上要 wine 改 exe 资源，本地也跑通了一次，产物 `release/ghx-1.3.4-win-x64.exe` 86 MB，`file` 认成 NSIS 自解压、内层 `win-unpacked/ghx.exe` 是 PE32+）。
v1.3.3 的融球（29/29）、v1.3.2 的个人页翻译（13/13）、v1.3.1 的现场恢复（8/8）在各自批次验过，这批没有回头改那些模块。回到底部、评论分页、
私有图片等更早验过的条目**这次没有复跑**；`verify-*.py` 里其余脚本更早通过，改动碰到对应模块时再跑，
不要因为「历史全绿」就跳过。`scripts/repro-upgrade.py` 是复现升级场景的一次性脚本，不是闸门。

---

## 6. 发版

### 6.1 版本规则

- 补丁位 +1；满 10 进次版本（`0.9.9 → 1.0.0`）。
- 版本号**只在 `package.json` 维护**，`scripts/sync-version.mjs` 同步到 gradle：`versionName` = 字面版本，`versionCode` = `major*10000 + minor*100 + patch`（1.2.0 → `10200`）。
- 当前：`versionName 2.0.0` / `versionCode 20000`，已发正式版（2026-12-11，CI run `48699315413`）。三个包：APK 20.5 MB / mini 4.4 MB / exe 85.6 MB，两个 APK 的证书 SHA-256 都是 `fd6a8ea4…`。

```bash
node scripts/bump-version.mjs 1.2.0    # 传「当前」版本，产出 1.2.1
node scripts/sync-version.mjs 1.2.0    # 只同步，不升
```

### 6.2 流程

```bash
npx tsc -b && npx vitest run && pnpm build
npx cap sync android && (cd android && JAVA_HOME=/opt/jdk-21.0.2 /opt/gradle-8.11.1/bin/gradle assembleDebug --no-daemon)
# 归档安装包：cp …/app-debug.apk /workspace/ghx-X.Y.Z-debug.apk

git add -A
git commit -m "fix: 说清为什么"      # 提交信息写「为什么」，不是「改了什么」
git tag -a vX.Y.Z -F /tmp/notes.txt  # 注解 = 发版说明正文
git push gh main
git push gh refs/tags/vX.Y.Z
```

### 6.3 CI 行为（`.github/workflows/build-apk.yml`）

| 触发 | 结果 |
|---|---|
| push `main` / PR | 只跑构建，留 30 天 artifact |
| push tag `v*` | 构建 + 发 Release（附 APK），**默认预发布** |
| `workflow_dispatch` | 手动跑 |

**产物命名与下载**（v1.9.2 起）：Artifacts 区**一个安装包一个 artifact**，名字是
`ghx-<版本>-android` / `ghx-<版本>-watch` / `ghx-<版本>-windows`，下回来的 zip 里就一个文件。
早先两个 apk 塞在一个 `ghx-<版本>` 里，想只要手表版也得下 24 MB 再解压 ——
GitHub 的 Artifacts 只能整包 zip 下载，这是平台限制（`actions/upload-artifact#3`），
拆分 artifact 是唯一能「按包下」的做法。

**运行页面（run）的 Summary 会写一张表**：版本、三个包各自多大、说明了装哪个、
以及这次是分支包还是 Release。不用展开 job 翻日志。表里体积是 `stat` 现算的，
文件缺失会写「未产出」——空单元格看不出是没做出来还是脚本漏了。

tag 触发时还会跑 `desktop` job（windows-latest）：`electron-builder --win portable` 产出 `ghx-<ver>-win-x64.exe`，校验 MZ 头与体积后挂到同一个 Release。它 `needs: build`，所以 Release 一定先存在；APK 失败时桌面 job 不会跑。

tag 触发时版本取 tag 名，所以 **tag 必须与 `package.json` 一致**，否则产物版本和关于页对不上。

### 6.4 正式版 vs 预发布

发版说明直接取 tag 注解。要发**正式版**，注解里必须有一行 HTML 注释：

```markdown
<!-- release: stable -->
```

- 有 → 不勾 Pre-release，并占用 `/releases/latest`（用户端会弹更新）。
- 没有 → 预发布，`latest` 不动，静默更新。

日常改动发预发布；用户确认过的版本才发正式版。当前 `latest` = **v2.0.0**（正式版，三个包齐全）。它之前的 v1.8.1 ～ v1.9.5 全是预发布，v1.9.6 ～ v1.9.10 没有单独发 tag，内容一起进了 2.0.0；再往前一个正式版是 v1.8.0。

CI 第 18 步 `Verify signature` 硬校验指纹，签错直接失败——这是防止「包能装但覆盖不了」的最后一道闸。

### 6.5 发版说明从哪来

tag 注解的 subject + body。CI 会追加安装包（APK + 桌面 exe）文件名、覆盖安装说明、`Full Changelog` 链接。所以注解要写给人看：**用户能感知的变化在前，内部重构在后**。

**注解里不要用行首 `#`**：`git tag -F` 会把 `#` 开头的行当注释删掉，`## 有电脑版了` 这种小标题会整行消失（v1.3.4 踩过一次，Release 只能事后 PATCH 补）。要分段就用 `**加粗**`，或者用空行分段。

**注解里也不要自己写「安装包是哪个文件」**：CI 会自动在正文尾部追加 `**下载**` 段，两个产物都写成 Markdown 直链（`releases/download/<tag>/<file>`），后面再接 `Full Changelog`。v1.3.9 的注解里手写了一遍、还写错成 `ghx-1.3.9.apk`（实际资产是 `-debug.apk`），结果 Release 里出现两段互相矛盾的安装说明。

**链接必须写在正文里，不能只靠底部 Assets**：v1.4.1 发完用户问「电脑版安装包在哪」—— 手机上 Release 页面正文里只有纯文本文件名（不可点），真正的资产在页面底部还要再点开一层，等于没给入口。现在 CI 直接生成带链接的 `**下载**` 段（`.github/workflows/build-apk.yml` 的 notes 步骤），点一下就下。

---

## 7. 网络与凭据（本沙箱实测，别照旧文档做）

### 7.1 `git push` 会 TLS 中断 → 强制 HTTP/1.1

症状：`ls-remote` 能通，`push` 报

```
GnuTLS recv error (-110): The TLS connection was non-properly terminated.
```

读操作走小请求没事，写操作要上传 pack，就断。**加一个参数即可**：

```bash
git -c http.version=HTTP/1.1 push gh main
```

2026-11-22 用这条把 `main` 与 `v1.2.0` 都推上去了，CI 正常触发。若仍失败，再考虑降到 SSH 或走 API 兜底（§7.4）。

2026-11-28 又遇到一次：连着两次 135 秒连不上（`Failed to connect ... port 443`、`GnuTLS recv error`），
第三次带 `-c http.connectTimeout=20` 也一样。**但同一时刻 `ls-remote --tags` 是通的。**
结论：别把这种失败当成「令牌坏了」或「仓库挂了」，直接重试——写进循环里跑：

```bash
for i in 1 2 3 4 5 6; do
  git -c http.version=HTTP/1.1 push gh refs/tags/v1.2.3 && break
  sleep 8
done
```

这次第一次循环尝试就成功了。另外 `gh.zjkl0330.dpdns.org` 的 git 端点回
`401 需要在浏览器中先完成一次授权`，**不适合自动化推送**，别拿它当兜底。

### 7.1.1 `api.github.com`：Bearer 会 401，Basic 可用

查 CI 状态时发现：

| 写法 | 结果 |
|---|---|
| `-H "Authorization: Bearer <PAT>"` | `401 Bad credentials`（同一枚令牌，git push 却能过） |
| `-u "x-access-token:<PAT>"` | `200`，一切正常 |

需要读 `actions/runs`、`releases` 时用 Basic。匿名调 `api.github.com` 会撞共享出口 IP 的限流（`403 rate limit exceeded`），别用它判断仓库是否公开。

### 7.2 凭据不落盘

不要把 PAT 写进 `git remote url`、`.git-config`、`.git-credentials`。用一次性 askpass：

```bash
cat > /tmp/askpass.sh <<'EOF'
#!/bin/sh
case "$1" in
  *sername*) echo "x-access-token" ;;
  *) echo "$GHX_TOKEN" ;;
esac
EOF
chmod +x /tmp/askpass.sh

export GHX_TOKEN=<PAT>
export GIT_ASKPASS=/tmp/askpass.sh GIT_TERMINAL_PROMPT=0
git -c http.version=HTTP/1.1 push gh main
rm -f /tmp/askpass.sh    # 用完删掉
```

### 7.3 **不要从会话记录里 grep 令牌**

历史做法是 `grep -oE "ghp_[A-Za-z0-9]{30,}"` 翻 `.jsonl` 日志——这等于把泄露面越滚越大，而且拿到的多半是已撤销的。**正确做法：直接向用户要一个新的 PAT，并提醒他用完撤销。** 令牌明文进过对话就视为已泄露。

### 7.4 远端与兜底

| remote | 地址 | 用途 |
|---|---|---|
| `gh` | `https://github.com/zjkl0330/ghx.git` | **唯一推送入口** |
| `origin` | `https://gh.zjkl0330.dpdns.org/zjkl0330/ghx.git` | 自建代理，git 端点要认证（401），别用 |
| `legacy` | `https://gh.zjkl0330.dpdns.org/827802685/ghx.git` | 旧的公开镜像记录，别用 |

极端情况（`github.com` 写操作完全不可用）才用 `scripts/push-via-api.py`：它经 Git Data API 提交树，`BASE` 必须是本地存在、且树与远端 main 相同的提交（通常 `HEAD~1`）。副作用是本地与远端 commit hash 分叉（树相同），属于可接受状态。**任何时候都不要 force push。**

---

## 8. 架构地图（别通读 `src/`）

### 8.1 目录

| 位置 | 内容 |
|---|---|
| `src/App.tsx` | 约 3600 行，壳：路由栈、弹层、返回键、启动副作用、账号、镜像 |
| `src/lib/` | 70 个纯逻辑模块，与 UI 解耦，可单测 |
| `src/ui/` | 63 个组件：路由页（`*Page.tsx`）、弹层（`*Sheet.tsx`）、基础件 |
| `src/styles/theme.css` | 6513 行，所有视觉唯一来源，含 CSS 变量与全部响应式 |
| `android/app/src/main/java/dev/zjkl/ghx/` | 原生层：下载、通知、渲染兜底 |
| `scripts/` | 45 个验证/构建脚本 |
| `docs/` | 设计文档 + 截图 + 本文件 + `RULES-SUMMARY.md` / `STYLE.md` + `archive/` |

### 8.2 七个核心机制（细节在 `AGENTS.md` §134 起）

1. **返回键**（`backnav.ts`）：键盘 → 口令面板 → 路由栈 → 弹层 → 多选 → 非首页 Tab → 二次确认退出。**新增页面必须同步改 `backnav.ts` 并补测试**。
2. **缓存**（`cache.ts`）：GET 默认缓存，TTL 按路径；**新增写接口必须扩 `invalidationPrefixes()`**。
3. **翻译**（`translate.ts` + `linkguard.ts`）：Edge → Azure → MyMemory → Google；链接与行内格式用 ⟦⟧ 占位保活；名字不翻。
4. **加速站**（`mirrors.ts`）：`path` 与 `url` 两种拼法，传错就 404；**内置表只有官方直连**，其余由用户自己填；迁移只跑一次（`ghx.mirror.restored`）。
5. **导航**（`routes.ts`）：二级页面一律路由栈；弹层只放「单层、无下钻」。
6. **传输层**（`api.ts`）：分页靠 `Link`，缺失时按满页推断；条件请求必须绕过缓存读、成功仍写回 etag。
7. **下载**（`download.ts` + `ChunkedFetch` / `ResumeState` / `DownloadService`）：必须 206 才分片；`MAX_PARTS=32`、`MIN_PART=2 MiB`（2 MB 以下不切，5 MB 切 3 片）；断点账本独立于文件长度；前台服务是唯一能挡 Android 12+ Freezer 的东西。

### 8.3 硬约束（违反就是返工）

1. 只做 Android APK，不做 Web 版，按 **390×844** 触摸尺寸设计。
2. 不引入后端、不做账号体系、不加遥测。
3. **禁止自动 commit / push**——做完只报告改动与未提交状态，等用户发话。*（本文件这次同步到 GitHub 是用户明确要求的，属于授权例外。）*
4. 破坏性操作（删仓库、转私有、批量改可见度、删分支）必须二次确认。
5. 新增纯逻辑必须有单测，**总数只增不减**。
6. 视觉只用 `theme.css` 的 CSS 变量。
7. 版本 patch +1，满 10 进 minor。

---

## 9. v1.1.5 → v1.2.0 踩过的坑（这一段最省时间）

| 症状 | 当时的误判 | 真因 | 修法 |
|---|---|---|---|
| 1.1.2 起「打开闪退」，开屏动画后进程消失 | 依次怀疑旧 WebView → ES2020 语法 → 渲染进程被杀 → 内存不足，**四次都猜错** | `DownloadHub.downloadDir()` 里静态 `app` 为 null → NPE，抛在 `CapacitorPlugins` 线程，进程被系统杀 | `DownloadHub.install(Context)`（Application 与插件 `load()` 各调一次）+ 用处处判空 + 插件方法全部 `try/catch → call.reject` |
| 崩溃栈写进文件却看不到 | 以为处理器没触发 | 处理器写普通日志，回放只认 `[FATAL]` 前缀 | 崩溃单独写 `crash.txt`；崩溃栈从 `ApplicationExitInfo.getTraceInputStream()` 取（进程已死时唯一可用证据） |
| 排查界面混进正式包 | —— | 排查期插的 DOM 面板与流水账没清 | 全部回滚，只留不可见的 `crash.txt` |
| 1.1.3 升级后加速站全没了 | 以为迁移写错 | v1.1.0 的站点表是**包内常量、从未落盘**，`localStorage` 里没有可迁的记录 | 从 `ghx.mirror`（选中站）、`ghx.mirror.speed`（测速快照）、下载历史 URL 里回收地址，带 `guess:true`，一次性键 `ghx.mirror.restored` |
| 底栏「圆角之外也是模糊的」 | 以为 `backdrop-filter` 溢出圆角 | `.glass-backdrop` 是**整屏宽 × 132px 的矩形**，自带 blur 与向上渐隐，胶囊左右 12px、上方 64px 都在糊正文 | 压暗层改成与胶囊同 `inset / 高 / 半径`（`--tabbar-h` `--tabbar-radius` `--tabbar-gap` `--tabbar-inset` 四处共用），悬浮态去掉自身 blur，缓向渐隐只留给贴底通栏 |
| APK 商店是两列 | 以为当前 CSS 是双列 | v1.1.0 确实是 `1fr 1fr` 网格，**v1.1.2 起已改单列**；用户装的是旧包 | 加 `.shop-grid > .shop-card { width: 100% }` 兜底，父级 flex 方向失效也排不出两列 |
| 两套渲染进程兜底互相遮蔽 | —— | `GhxWebViewClient.onRenderProcessGone` 覆盖后没调 `super`，Capacitor Bridge 的监听链（`RendererGuard`）永远收不到 | 先 `super`（记录、清缓存、重载 / 兼容模式），没人处理才退到屏幕提示，两条路都 `return true` |

**方法论教训**（比上面任何一条都重要）：

- 崩溃先问系统要账本（`ApplicationExitInfo`），别从症状反推原因。
- 用户给的截图 / 堆栈是硬证据，优先于任何推断。这次绕了一大圈，最后是用户截图里的 `DownloadHub.downloadDir` 一锤定音。
- 改了三次还没好，就该停下来换取证手段，而不是再猜第四个原因。

---

## 10. 已知边界与未完成

| 项 | 状态 |
|---|---|
| 真机验证缺口 | **没有模拟器 / KVM / adb**。Android 行为只有「静态断言 + JVM 测试 + 用户回执」三种证据。通知外观、`WakeLock`、前台服务在定制 ROM 的表现、安装器流程，**均未在真机验过**，别写成「已验证」 |
| APK 体积 | 约 20.6 MiB，主体是 OPPO Sans 全字重。换 OFL 字体可子集化到 2 MB；**现有字体子集化违反其许可**，别做 |
| 签名密钥 | 只有私有备份与 GitHub Secrets 两处。丢了就永远无法覆盖升级，只能换包名重新发 |
| PAT | 明文出现过多次，一律视为已泄露；每次交接都建议用户撤销重签 |
| ROADMAP 未开工 | Discussions / Projects / pinned 走 GraphQL；`docs/ai-plan.md`、`docs/cross-platform.md` 是已定方案未动手 |
| 私有仓库图片 | **v1.2.1 已修**：`<img>` 加载失败后走 API contents 取字节换 `blob:`；公开图不受影响 |
| 备份存到云盘 | 走 SAF（`ACTION_CREATE_DOCUMENT`），Google 云端硬盘是系统面板里的一个位置；**手机上没装 Drive 就选不到它**，此时只能存本机。没有接 Drive REST API，所以不能「直接登录 Google 账号上传」 |
| 备份的边界 | 不含设备密钥、审计日志、翻译缓存、热门快照、下载记录；不含密钥的备份只能恢复设置，账号要重新导入 —— 备份面板里已写明 |
| 副密钥不设防 | 按用户要求「可以直接展示」，所以拿到已解锁手机的人点开令牌面板就能看到副密钥。主密钥仍需查看密码 / 启动口令 |
| 加速站恢复的边界 | 若 1.1.10 / 1.1.11 启动后自动测速已把 `ghx.mirror` 与快照覆盖成官方，旧地址**不可恢复**（数据已被覆盖），只能让用户重填 |
| 取消下载的延迟 | 走**分片**路径时取消很快（主循环 150ms 一轮 + `abortAll()` 逐条 `disconnect()`）。走**单连接**路径（线路不支持 Range，或探针就失败了）时，读循环只在每读到一块字节后才看 `cancelled()`；若服务器连第一个字节都还没发，取消要等到 `readTimeout`（最长 60 秒）才生效 —— 界面上是「点了取消，转了一会儿才停」。这是既有行为，v2.0.0 没改（改它要动读循环的中断语义，得真机验） |

---

## 11. 与 2026-11-21 那份交接单的差异

旧单（`docs/archive/handover-2026-11-21-v0.9.3.md`）对应 v0.9.3，以下结论已被推翻或过期，**照它做会走弯路**：

| 旧说法 | 现在 |
|---|---|
| 「`git push` 不可靠，一切走 `api.github.com`」 | 可用，只是要 `-c http.version=HTTP/1.1`；API 退回兜底 |
| 「本地与远端 hash 必然分叉」 | 不再分叉，`main` 与远端同源（当前 `cc3bad1`） |
| 「单测 1285」 | **2235** |
| 「验证脚本 16 个」 | 116 个脚本，其中 `verify-*.py` 107 个 |
| 「从会话记录 grep PAT」 | **禁止**，直接向用户要新的 |
| 「原生逻辑 72 条」 | 89 条 |
| 版本 0.9.3 / `latest` 指 v0.8.9 | v1.2.0，`latest` 指 v1.2.0 |

同步现状时，`AGENTS.md` 的「现在到哪一步了」是逐版本流水账，搜关键词比读源码快；但**它不记录 1.1.5 之后的坑**，最新一段在本文 §9。

---

## 12. 第一天 checklist

- [ ] `pnpm install --frozen-lockfile`
- [ ] 恢复 `keystore/ghx-release.jks` + `android/keystore.properties`，`apksigner` 指纹 == `fd6a8ea4…`
- [ ] `npx tsc -b` 无输出；`npx vitest run` == **1523**
- [ ] `pnpm build` 后 `vite preview --port 4173`，`xvfb-run -a python3 scripts/verify-features.py` == **77**
- [ ] 读 `RULES.md`（行为）/ `docs/RULES-SUMMARY.md`（速查）+ `AGENTS.md` §七个核心机制 + §硬约束；动界面前读 `docs/STYLE.md`
- [ ] 向用户要 PAT；确认远端 `main` 与 `v1.2.0` 都在
- [ ] 问清这次要做什么——**不要主动扩大范围**

---

*本文件随版本更新。改完发版时顺带把 §5 的数字与 §6.4 的 `latest` 指向同步一遍，别让它变成第二份过期文档。*
