# ROADMAP.md — 往 GitHub 网页端功能补全

> 目标：用户打不开 github.com，所以网页端能做的事，App 里都要能做。
> 边界：纯客户端直连 REST，无后端。需要 `client_secret` / webhook 接收 / FCM 的功能不做。
> 每完成一批发一个小版本（patch +1，满 10 进 minor）。

> **跨平台**：iOS / Windows / macOS / Linux 的取舍、兼容性摸排与 P0–P4 计划见 [`docs/cross-platform.md`](docs/cross-platform.md)。
> **AI 能力**：动作枚举、令牌隔离的三条路线（本地执行器 / Worker 代理 / 直连）、分阶段计划见 [`docs/ai-plan.md`](docs/ai-plan.md)。

## 现状盘点（v0.8.4）

| 能做的事 | 说明 |
|---|---|
| 仓库 | 列表（全量分页）、筛选、排序、**`Public` 旁标出 `APK` / `EXE`（发行版含安装包；一页 25 个仓库合并成 1 次 GraphQL，24 小时缓存含空结果，游客不查）**、**置顶/收藏（本地 KV，按账号分片）**、新建、改简介/主页/topics、单条与**批量操作（可见度 / 归档 / 加话题）**、删除、star、fork |
| 源码获取 | 下载默认分支 ZIP（**走统一下载面板：逐条测速、按最快线路下、失败换线**，候选含 gh-proxy 的 codeload 直取与 github 302 两条不同路径）、复制仓库网页地址、浏览器打开仓库 |
| 自述 | README 渲染（标题/列表/代码块/表格/任务列表/图片/徽章）、**链接真能点（外链 / 相对路径 / `#锚点`，github 地址自动套加速前缀，表格内链接同样生效）**、目录（1–3 级标题、点击跳转、滚动高亮）、中文版优先、四通道机翻 |
| 代码 | 目录浏览、面包屑、文件查看（行号 + 语法分类）、**文件内查找（计数 / 上下跳 / 高亮）**、**一键复制内容 / 链接 / 路径**、**字号三档与长行折行**、图片预览（加速失败回退原图）、二进制提示、单文件新建/编辑/删除、**提交历史逐页加载（`Link` 头 + sha 去重）**、单次提交 diff |
| Gist | 列表（自己的含私有 / 他人只公开）、详情、新建、编辑（描述 + 多文件增删改名，只发改动项）、删除、加星、复制全部与单文件、网页打开；`GET /gists` 与 `/users/{login}/gists` 两种范围 |
| 模板 | Issue：读 `.github/ISSUE_TEMPLATE/*.md|yml`，frontmatter 与表单都转成可编辑正文（表单字段拼成 Markdown，注明不是控件）；PR：六个候选路径按优先级找 `pull_request_template.md` 并预填 |
| 限定搜索 | 仓库页放大镜进入，搜索锁 `repo:owner/name`，类别收窄为代码 / Issue / PR / 提交；代码与提交结果直接打开文件 / 提交 |
| Issues | 列表（**翻页加载**、开/关/全部 + 关键词 + 标签计数）、**高级筛选（作者 / 指派 / 里程碑 / 标签 / 近 N 天更新，条件进服务端 query）**、详情、正文与评论 Markdown、评论、新建、关闭/重开（带 `state_reason`）、标签整体替换、指派、**设置里程碑**、锁定、认领 |
| Pull Requests | 列表（**翻页加载**、含**客户端高级筛选**：接口不支持 labels/assignee/since）、详情（对话/更改分段）、逐文件 diff（单文件 400 行截断）、提交列表、批准/要求修改、合并（squash/merge/rebase，带 head sha 防错合）、关闭/重开、新建 |
| 分支 / Tag | 分支列表（默认分支置顶）、新建、删除、改名（含 `/` 的编码）、标签列表与新建/删除（轻量/附注） |
| Actions | 工作流列表、启停、按 ref 触发（**含 `workflow_dispatch.inputs` 动态表单**）、运行列表、作业步骤、取消、全部重跑、**只重跑失败作业**、**单作业重跑**、**日志下载解压查看**、**产物列表与删除**、**产物下载（App 带令牌取，走统一下载面板）**、**删除运行记录** |
| 发行版 | 列表、**附件下载（与安装包同一套测速选线，候选 6 条：自建 + 四个能吃包的代理 + 官方兜底；`.apk` 附件同样能应用内下载并调起安装器）**、新建（可存草稿）、编辑（标签/标题/说明/预发行）、发布草稿、删除附件、删除发行版（可同时删 tag） |
| 通知 | 收件箱（未读/全部）、按仓库分组、**线程直读（面板内看最近 8 条评论，Markdown 渲染）**、标记已读/完成、全部已读、条件请求 304 省配额、铃铛未读红点 + 5 分钟轮询 |
| 搜索 | 仓库 / 代码 / Issue / PR / 用户 / 提交 六类，配额提示，不做输入即搜；**代码命中自动定位并高亮**；用户结果带头像与组织徽标，关键词可带 `@` |
| 多账号 | 保险库存多个 PAT，顶栏账号名或个人页账号卡片一键切；**每账号一套工作区（路由栈 / 列表 / 搜索词 / 筛选 / 排序 / 未读 / 置顶），切走再切回接着看**；客户端实例复用，切回走缓存；切换记审计；**同时 star / 同时复刻（勾几个账号就同时对几个账号动手，逐条回执，已完成的自动标「不用动」）** |
| 多设备 | 手机满宽、平板 620px 居中、大屏 760px 居中；横屏（任意高度）内容铺满不留白；弹层同宽居中；四边 safe-area；横屏矮屏压底栏并收窄到 460px；锁双指缩放（系统字号仍生效） |
| 全屏 | 状态栏/导航栏透明、内容铺满整块屏幕（Android 6–15 一致）；真实 insets 由原生注入成 CSS 变量；设置里可开「沉浸式全屏」藏掉系统栏，边缘滑入临时唤出；键盘弹出时页面让位、底栏淡出 |
| 外观 | 液态玻璃底栏（悬浮胶囊或贴底通栏；深色 0.26 底色 + `blur(12px)`，浅色 0.20 + `blur(6px)`；1px conic 镜面环由 `::after` 蒙版只留边；背后压暗层 + 环境光）、GitHub 猫反色图标（白底 + 深色圆盘） |
| 自定义 | 强调色六选一（蓝 / 紫 / 青 / 绿 / 琥珀 / 洋红）、底栏形态与文字、背景纯色或氛围光、玻璃三档（通透 / 标准 / 厚实）、动效两档；即时生效并记住 |
| 启动画面 | 系统启动屏（矢量正圆图标，Android 6–15 同一套）→ 首屏内联遮罩（同图标 / 同底色 / 同位置）→ 淡出到页面；`values-night` 深色启动屏 |
| 机翻覆盖 | 仓库、星标、热门三处列表与详情页简介统一走 `pickDescItems`；自述另按语言版优先；`isNameLike` 拦住拼音 / camelCase / 编号型名字，不送机翻 |
| 用户与社交 | 用户主页（资料事实行 / 三个统计 / **内联主页自述** / 仓库三种排序 + 只看源仓库 + 加载更多）、关注/取关、关注者与正在关注可点开列表并继续跳转、我的主页入口；仓库详情与 Issue/PR 作者、审核人都能进主页 |
| 主页自述 | 读 `{login}/{login}` 仓库的 README 直接铺在资料下方：标题（含 `<h1 align=center>` 写法）、列表、表格、代码块、图片全部渲染，图片走加速前缀并在失败时回退原图；超过 300px 折叠成「展开全文」；自己账号可**新建/编辑**（带 sha 乐观锁，避免把更新当新建）；没有自述时给出「建同名仓库」的引导 |
| 数据看板 | 仓库/Star/提交/连续活跃四个指标；活动柱状图（14 / 30 / 90 天可切，提交·Issue·PR 三色堆叠）；**贡献日历（13 周格子图，深浅五档，虚线标未来；点格子看当天明细 —— 类型拆分 + 动过的仓库，方向键可走）**；语言分布（按仓库数，尾部合并「其它 N 种」）；**Star 排行（默认 5，可展开全量）**；最近推送；仓库构成（源/fork/归档/话题/90 天没动）；接口配额条 |
| 仓库设置 | 简介/主页/默认分支/功能开关/合并策略、改名（带影响清单）、转移、协作员列表、Watch 订阅 |
| 热门缓存 | 时间段 × 语言各存一份（内存 / 本机 / 请求缓存三层）；切换实测 27–31ms、0 请求（旧 740ms）；空闲预取另两个时间段；10 分钟内不发请求，超过先渲染再静默刷新；冷启动 147ms 出列表（旧 868ms）；**无令牌可看（游客只读、榜单按 `anon` 单独存）** |
| 其他 | 多 PAT 保险库、令牌体检、星标、热门、检查更新、加速站管理、审计日志、冷启动快照、可序列化路由栈 |

## 本批（v0.5.3）交付明细

P0 六项与 P1 六项全部落地，外加两处顺手补齐（提交历史页、Issue 指派与锁定）。新增 12 个 lib 模块、17 个页面/组件，单测 467 → 564。

| 计划项 | 落地情况 |
|---|---|
| P0-1 底座 | `routes.ts`（可序列化路由栈）、`paging.ts`（Link + 满页兜底）、`api.rawText`、ETag/304、`markdown.ts` 表格与任务列表、`cache.ts` TTL 与失效前缀 |
| P0-2 Issues | `issues.ts` + `IssuesPage` + `IssuePage` + `ComposeSheet`，含指派人（整体替换）与锁定对话（四种原因）；PR 过滤与 `PUT labels` 整体替换两个坑都已处理 |
| P0-3 PR | `pulls.ts` + `PullsPage` + `PullPage` + `DiffView`，`mergeable` 2 秒重取、405/409/403/422 分开提示 |
| P0-4 代码 | `code.ts` + `RepoPage` + `CodePage` + `FileEditor` + `CommitsPage`（文件历史与单次提交 diff），目录/文件/图片/二进制四态，409 与 workflow-404 提示 |
| P0-5 分支/Tag | `refs.ts` + `RefsPage`，含 `/` 的改名、轻量标签 |
| P0-6 Actions | `actions-ext.ts` + `LogSheet`，日志解压排序、Artifacts、重跑与删除全部接线 |
| P1 通知 | `notifications.ts` + `NotificationsPage`，classic-only 判断前置 |
| P1 搜索 | `search-ext.ts` + `SearchPage`，六类查询拼装与配额文案 |
| P1 用户社交 | `repo-admin.ts`（用户部分）+ `UserPage` |
| P1 仓库设置 | `RepoAdminPage`，改名后路由与快照 key 一起换 |
| P1 Release | `release-ext.ts` + `ReleasesSheet`（编辑/发布/删附件/删 tag） |
| P1 Watch | `repo-admin.ts` 订阅部分，只对 classic PAT 显示 |

## 与计划的偏差（都是实测撞出来的，不是偷懒）

| 计划 | 实际情况 | 处理 |
|---|---|---|
| 用 `js-yaml` 解析 `workflow_dispatch.inputs` | 只需要缩进层级、`- ` 选项、`key: value` 这三件事，引 40KB 解析器不划算 | 手写 `parseDispatchInputs`，支持 string/boolean/choice/environment/number 与行内/块状 options，解析不出来就降级成「只填 ref」 |
| 「上传发行版附件」 | `uploads.github.com` 响应**没有** `Access-Control-Allow-Origin`，预检过不去；curl 直传 201 说明端点没问题，纯跨域限制。原生 `CapacitorHttp` 也不支持二进制请求体（JS 字符串过桥按 UTF-8 编码，会把 APK 传坏） | 界面不提供上传，改成「网页上传附件」入口并在面板里写明原因；删除/改名/改说明仍可做 |
| 锁定/解锁后立刻重拉详情 | GitHub 偶尔会返回旧值，界面表现为「点了解锁又变回已锁定」 | 改成按请求结果本地置位、失败回滚，不重拉（只改 `locked` 一个字段，没有别的要同步） |
| 独立的 `MergeSheet` / `LabelPicker` | 合并只有「方式 + 确认」两步，标签是整体替换，做成独立弹层反而多一层跳转 | 并入 `PullPage` / `IssuePage`，`backnav` 里对应的 `merge` / `labels` 两个枚举一并删掉，不留死代码 |
| 日志用 `fetch` 直接取 | 日志是 302 到预签名 zip，浏览器里必被跨域挡住 | 真机走 `CapacitorHttp`（`responseType: 'arraybuffer'`）+ `fflate` 解压；浏览器里给出降级说明 |
| `Link` 头分页 | WebView 里可能读不到 | `nextPage()` 在无 Link 时按「本页是否满页」推断 |

## 硬边界（做不了，别答应）

| 功能 | 原因 |
|---|---|
| OAuth Web Flow 登录 | 需要 `client_secret`，不能放进 APK |
| GitHub App 登录 | 需要私钥签 JWT，必须服务端 |
| Webhook 接收 | 需要公网回调地址 |
| App 关闭时推送通知 | 需要 FCM + 服务端；只能前台轮询 |
| Wiki 内容 | 官方无 REST API，只能 clone `.wiki.git` |
| Discussions / Projects / Star Lists / 逐行 blame | 只有 GraphQL，需先加 GraphQL 通道 |
| PR draft → ready | REST 无此字段，需 GraphQL |
| 发行版附件上传 | `uploads.github.com` 无 CORS 头，WebView 发得出去读不回来 |
| 通知与 Watch（fine-grained 令牌） | 只有 classic PAT 支持；界面上直接给原因，不让人撞 403 |

## P2 与本批不做的项（自主决定，附理由）

| 项 | 决定 | 理由 |
|---|---|---|
| Gist | 不做 | 独立产品，要单独的 `gist` scope，与「管仓库」主链路无关 |
| GraphQL 系（Discussions / Projects / Star Lists / blame） | 不做 | 需新增 GraphQL 通道，成本与风险独立，本批没有收益 |
| 推送通知 / 后台同步 | 不做 | 违反「无后端」约束 |
| OAuth Device Flow | 不做 | 仍需访问 `github.com/login/device`，对目标用户不比「别处生成 PAT 再粘贴」更省事 |
| Pages / Packages / Secrets / Webhooks / 安全告警 | 不做 | 管理员向低频功能；Secrets 要 libsodium sealed box，Webhook 要后端 |
| Copilot 对话 | 不做（见下） | PAT 拿不到 Copilot token，见 `AGENTS.md` 的调研结论 |

## Copilot 结论（已核实，2026-11）

| 路径 | 结果 |
|---|---|
| `GET /copilot_internal/v2/token` | 对 PAT 返回 404 |
| `https://api.githubcopilot.com` 直连 | 400 `Personal Access Tokens are not supported` |
| `GET /copilot_internal/user` | 仍可读套餐信息（只读，无法用于推理） |
| GitHub Models | 2026-07-30 停服 |

→ App 里做不了「登录 GitHub Copilot」。可行的替代是「自带 OpenAI 兼容大模型」（DeepSeek / 通义 / Kimi / 硅基流动，CORS 实测可用，密钥复用现有 AES-256-GCM 保险库）。首个功能建议做「PR diff 讲解 + 一键生成 Issue/PR 描述」，但那是新一批的活，不在本批范围。

## 每批验收标准

1. `npx tsc -b` 无错，`npx vitest run` 全绿且总数只增。
2. 390×844 浏览器实走完整路径，收集 console 报错，截图留档。
3. 用真实令牌打一次 API，覆盖本批的写操作（create / comment / close / merge / edit file / dispatch / publish）。
4. `pnpm build` 通过，APK 签名指纹与历史一致。
5. 每个功能写清「哪些情况不支持」，不要用「应该没问题」糊过去。

## v1.4.3 交付（语言占比条 + 语言色表收敛，预览版）

上一版把「详情页只显示数字」这条线补了一轮，还剩一处：语言那一格只写一个词
（`TypeScript`），看不出它占八成还是只占一点。GitHub 侧栏那条彩条一直有，
`/repos/{owner}/{repo}/languages` 也一直能调，只是没接过。

| 以前 | 现在 |
|---|---|
| 语言格只写主语言一个词 | 四宫格下面一条彩条：前四门按字节占比铺开，剩下的合并成「其它 N 种」，图例写清每门多少百分比 |
| 语言色在 4 个文件里各抄一份，且抄得不一样（`RepoList` / `UserPage` 有 C / C# / Ruby / PHP / Vue / Svelte，`RepoDetailSheet` / `DashboardPage` 没有） | 收成 `lib/lang-color.ts` 一份，补到 50 门，统一走 `langColor()`，表里没有的一律灰 |
| 未知语言在语言分布图里用强调色兜底 | 统一灰色 —— 灰表示「不知道」，强调色会让人以为是某一门具体语言 |

实现要点：

- **百分比必须加起来 100**：每项各自 `round()` 会得到 33.3 + 33.3 + 33.3 = 99.9，
  用户会以为算错了。以 0.1% 为单位先取整，差额补到字节最多的一项。
- **排序要稳定**：按字节降序、同字节按名字。不排的话对象键顺序随接口抖动，
  同一仓库每次打开图例顺序都不一样。
- **0 字节要丢掉**：GitHub 会给空目录识别出 0 字节的语言，留着会画出一段 0 宽的空色块。
- **失败不弹错**：语言是补充信息，接口 500 就整块不出现，不打断详情页。
- **缓存 5 分钟**：这个端点要扫全树，但结果几乎不变；关掉详情再开不该重复打。

## v1.4.2 交付（仓库详情补全：fork 来源、上游状态、star 名单，预览版）

用户：「一些细支末节的地方你没有注意到，比如 fork 的原仓库不会展示，仓库 star 列表不会展示，
fork 仓库的更新最新版不会展示，等等，你自己仔细查」。

三句点名的是三件事，背后是同一个洞：**详情页只显示「数字」，不显示数字后面是谁、从哪来**。
顺着这个思路把 GitHub 仓库页侧栏逐项对了一遍，补了七处。

| 以前 | 现在 | 为什么要补 |
|---|---|---|
| fork 的仓库看不出从哪来 | 标题下「Fork 自 owner/name ›」，点进上游 | 列表接口一直带着 `parent`，只是没人渲染；二次 fork 时 `source` 才是最初那个仓库 |
| 不知道上游跑远了没有 | 「落后上游 3 个提交」/「领先 2 个」/「与上游一致」，落后时整行琥珀色 | 用户原话「fork 仓库的更新最新版不会展示」——真正想要的是「要不要同步」 |
| 不知道上游最新发到哪 | 同一行后半句「上游最新 v2.1.0」 | `/releases/latest`，404 当成「没发过版」而不是错误 |
| Star 数点不进去 | 数字变按钮 → star 名单（头像 / 用户名 / 组织标，最多 3 页） | GitHub 上 star 数就是入口；名单端点强制认证，401 要说人话 |
| 许可证、话题、主页只有编辑态可见 | 非编辑态一行 chips | 看别人的仓库时这三样完全看不到，等于白存了字段 |
| 不知道仓库多久了、多少人订阅 | 次要指标行：Watch 人数 / 创建日期 / 复刻网络 | `subscribers_count` 与 `created_at` 一直都在，只是没渲染 |
| 归档只在副标题里写两个字 | 标题下琥珀色只读横幅 | 点进「提交」「发版」才被拒，比提前说清更难受 |

实现要点与坑：

- `normalizeRepo` 现在递归拍平 `parent` / `source` 的 owner（它们也是对象，不处理会渲染成
  `[object Object]/ghx`）；但只留全名 / star 数 / 默认分支几项，整个对象塞进列表缓存会让每个 fork
  多背几百个字段。真要打开上游时按名字重新拉一份 —— 快照里的 star 数本来就旧了。
- compare 的 `basehead` 是 `上游owner:分支...自己:分支`：冒号不能被 `encodeURIComponent` 编码（GitHub 靠它分隔），
  分支名里的 `/` 又必须编码，所以逐段编码再用冒号拼。
- 对比失败不隐藏这一行：上游被删 / 转私有 / 改过默认分支都会 404，但「Fork 自 xxx」仍然成立，只是降级成
  「无法与上游比较」。
- star 名单分页：`per_page=40`、最多 3 页。`Link` 头有 `next` 才给「再加载」，到底了就明说「先显示前 N 个」。
- 点名单里的人先 `closeSheetTo('none')` 再 `pushTo({kind:'user'})`：弹层不收起会盖住刚打开的用户页。

顺手修的一个隐性崩溃：`visibleUserRepos` 拿到非数组（304 缓存 null / 接口换结构）时直接 `[...list]` 会
`TypeError: list is not iterable`，整页被 Boundary 接住变成错误页。现在非数组按空列表处理，并补了单测。

验收：新增 `scripts/verify-repometa.py`（27 条：普通仓库无 Fork 行、许可证/话题/主页可见、
模板与归档标记、Fork 自与落后 3 个提交、上游最新版本、琥珀色、Star 按钮与名单、点人离开弹层、
401 文案、compare 失败降级、点 Fork 自打开上游、无溢出、无脚本异常）。

## v1.4.1 交付（看板下钻：哪天 / 哪个仓库，预览版）

用户两句：「贡献日历，具体哪天数据看不了？」「还有被 star 的具体仓库看不到」。

上一版把看板做到「有图」，这一版补的是**图到数的入口**——数字后面是谁、哪一天，之前点不进去。

| 现象 | 根因 | 改法 |
|---|---|---|
| 贡献日历 91 个格子只有 `<title>`，手机上没有 hover，点上去毫无反应 | 格子是纯展示的 `<rect>` | 每格变成 `role=button` 的可点目标：点击选中、下方出当天明细（次数 / 提交·Issue·PR·其它 / 动过的仓库全名，可点进详情） |
| 键盘与读屏用户只拿到一张图，不知道光标在哪天 | SVG 无焦点语义 | 方向键左右一天、上下七天；roving tabindex（整张图一个 Tab 位）；选中格 `aria-pressed`，明细 `aria-live=polite` |
| Star 排行写死前 5，第 6 个以后没有入口 | `topRepos(repos,'stars',5)` 且无展开 | 标题右侧「全部 N 个 ›」，展开是全量（`STAR_MAX=300`，含 fork，降序），每行点进仓库 |
| 一个 star 都没有时整块消失，像没加载出来 | `topStars.length > 0` 才渲染 | 空态明写「还没有仓库被 star」 |

口径与坑：

- 明细新增 `dayBreakdown(events, date, offset)`，与 `contributionGrid` 同口径（提交按 `distinct_size`、
  WatchEvent / FollowEvent 不算、0 提交的 PushEvent 不计）。**单测里有一条直接拿两边的数字对数**。
- 方向键的起点必须用「当前选中日」而不是「焦点所在格」：焦点搬迁是异步的，拿焦点格算起点会
  出现「连按 ←← 只退一天」。选中变化后用 `useEffect` 把焦点搬到新格（只在焦点本来就在图里时搬）。
- 选中描边用 `var(--text)` 而不是强调色：level 4 的格子本身就是强调色，同色描边等于没画。
- 格子宽度上限 260 → 300，单格触控面积约 20px；`touch-action: manipulation` 防止双击缩放吞掉第一次点击。

验收：新增 `scripts/verify-dashdetail.py`（33 条：默认选中今天、点格子换天、空日子文案、
方向键四个方向、roving tabindex、明细里点仓库进详情、返回仍在看板、点格子零请求、
Star 排行 5 → 8 行展开与收起、无 star 空态、无溢出、无脚本异常）。

## v1.4.0 交付（安卓小窗显示兼容，预览版）

用户一句：「做一下安卓小窗的显示兼容」。

小窗（自由窗口 / 分屏 / 画中画）的问题不是「会不会崩」，而是「能不能用」——
窗口可能只有 320×360。实测出来的两处硬伤：

| 现象 | 根因 | 改法 |
|---|---|---|
| 360×400 下固定头部 128px，列表只剩一行半 | 响应式只写了 `(orientation: landscape)`，竖屏小窗完全漏在规则外 | 新增 `@media (max-height: 520px)`：顶栏 padding 6px、搜索 32px、分段间距 6px，头部降到 113px；底栏 58 → 50 |
| 弹层滚到下面，标题与关闭按钮全离开视口，小窗里遮罩只剩 16px，想关只能按系统返回 | `.sheet` 整块滚动，头部不固定 | `.sheet-head` 在矮窗下 `position: sticky`；`.sheet` 的 `padding-top` 必须归零（sticky 贴 padding box 顶边，留着会漏一条缝让内容透出） |
| 弹层露得太少 | `86vh` 在 400 高的窗口里只有 344px | 矮窗 92vh、极矮（≤400）96vh |
| 返回键把焦点落回列表行，Chromium 画 2px 纯黑 outline | 没写 `:focus-visible` | 换成品牌蓝、`outline-offset: -2px` |

**阈值 520 的理由**：覆盖 320×360 / 360×400 / 411×450 / 640×360 / 800×420；
不碰正常竖屏（≥640）与平板横屏（1280×800）。390×844 上量到的仍是 128px 头部与 58px 底栏。

验收：新增 `scripts/verify-smallwin.py`（61 条：五个尺寸各 11 条 —— 无横向溢出、头部 ≤115px、
底栏 50/46、列表能滚到底、弹层不越顶、头部 sticky、滚到底后关闭按钮完全可点、真点能关；
外加正常屏 3 条不受影响、设置页与看板在 320×360 不溢出、无脚本异常）。
反向验证：把 `max-height: 520px` 改成 100px（等效关闭）后挂 **23 条**。

## v1.3.9 交付（界面动效，预览版）

用户一句：「继续新加动效，界面不要那么死板」。

这一版只有样式，不动任何组件逻辑 —— 加的是「手感」：换屏有方向、按下有回执。

| 项 | 位置 | 说明 |
|---|---|---|
| 弹层入场 | `theme.css` | 从下方 32px 升上来（0.28s，`cubic-bezier(.22,.9,.28,1)`），遮罩 0.2s 变暗。**不做透明度淡入**：试过 `opacity: 0`，0.24s 里弹层是半透明的，背景列表的字会从头像和标题之间透上来，比不动更脏 |
| 列表依次入场 | `theme.css` | 前 6 行按 16ms 递进、第 7 行起统一 96ms，单行 0.22s；切页签到整屏落定 0.32s。第 7 行不封顶的话，第 6 行反而排在第 7 行后面，底部先冒出来 |
| 切页签 | `theme.css` | `.page` 0.16s 淡入 + 上移 6px；选中页签图标 1.12 倍回弹 |
| 按压 | `theme.css` | 按钮 0.97、图标按钮 0.92、行 0.995、chips 0.96、分段控件背景 0.16s 过渡 |
| 桌面 hover | `theme.css` | `@media (hover:hover) and (pointer:fine)`：行 / 卡片 / 操作项换底色，按钮与 chips 提亮；触屏不给，避免点完色块粘住 |
| 其它 | `theme.css` | 批量操作条 0.2s 升起；弹层关闭按钮 hover 转 90° |

**三条纪律（写进 AGENTS）**：

1. 只动 `opacity` / `transform` —— 不碰宽高与间距，动画期间布局不变；
2. 一律 `backwards` 收尾，不用 `both` / `forwards` —— 结束后必须回到 `transform: none`，
   否则元素变成 containing block，弹层里 `position: fixed` 的后代坐标会跑偏；
3. 时长 0.3s 以内、依次入场总时长 0.36s 以内 —— 各 `verify-*.py` 在 500ms 后截图，
   到那时必须已是终态。

**能关**：「设置 → 外观 → 动效：精简」把时长压到 0.01ms 并把 delay 归零（只压时长不压 delay
会看到逐项闪现）；系统「减少动态效果」整段 `animation: none`，弹层直接出现。

验收：新增 `scripts/verify-motion.py`（17 条：动画名、delay 递进、落定后 `transform: none`、
关掉再开重播、动画期间点得动、精简模式时长与 delay、系统 reduce、**有/无动效两种上下文里行坐标完全一致**）。
反向验证：抽掉 `.page` / `.sheet` 的动画与整块 delay 后挂 5 条。

## v1.3.8 交付（跳转 GitHub App + 返回不再丢现场，预览版）

用户一句：「添加跳转到 Github 应用的选择」。

仓库详情里新增一行「在 GitHub App 中打开」，把仓库交给系统去挑 GitHub App。

| 项 | 板块 | 说明 |
|---|---|---|
| 新操作 | `src/lib/action-order.ts` | `DETAIL_ACTIONS` 加 `github-app`，默认排在「复制仓库地址」后面；老偏好里没有这个 id，`normalizeActionOrder` 会补在末尾 |
| 跳转 | `src/lib/github-app.ts` | `isGithubWebUrl` 白名单（只认 https + github.com / gist.github.com + 有路径）、`repoWebUrl` 拼地址、`hasGithubApp` 判断平台、`openInGithubApp` 执行 |
| 为什么不用 `openExternal` | `update.ts` | 那条走 Capacitor 的 Browser 插件（Custom Tabs），Intent 里写死浏览器包名，装了 GitHub App 也不会跳 |
| 原生路径 | `Bridge.launchIntent()` | 把 WebView 地址设成 github.com 页面 → 非本站导航被拦下 → `ACTION_VIEW` 交给系统：App Links 验过就进 App，否则弹选择器 / 落回浏览器 |
| 桌面 | `RepoDetailSheet.tsx` | `window.ghxDesktop.desktop` 为真时副标题说实话（桌面版没有 GitHub App），点击走系统浏览器 |
| 安全 | `github-app.ts` | 字符串会原样进 `location.assign`，`javascript:` / `data:` / `intent:` 与任意主机一律拒绝 |

验收：新增 `scripts/verify-github-app.py`（11 条：网页端文案与地址、App 自身不被导航走、
桌面端文案与回执），反向验证（让 `hasGithubApp` 恒真）挂 2 条；单测 +11（1655）；
`verify-actionorder.py` 13 项、`verify-features.py` 仓库详情 12/12。

### 同一批：点进仓库再退回来，不再是「刚打开这一页」

用户一句：「热门搜索点击进仓库后返回的是主页，查查还有其他返回地方是这样的跳转跨度过大」。

根因是结构性的：路由（仓库页 / Issue / 设置…）压上来时，App 用 `!route && tab === 'x'`
渲染页签，等于把整页从 DOM 摘掉 —— 组件里的 `useState` 全部归零。详情弹层里的
「仓库主页」正是压路由那一下，所以退回来看到的是重新挂载的空页面。

| 项 | 板块 | 说明 |
|---|---|---|
| 热门 | `HotPage.tsx` | 搜索词、排序改 `useKeptState`（按 `tokenId` 分键）；带词进来时初值直接进搜索态，不先贴榜单闪一下 |
| 星标 | `StarsPage.tsx` | 搜索词、看法、语言、文件夹选择改 `useKeptState`（按 `accountId` 分键） |
| 全局搜索页 | `SearchPage.tsx` | 类别、搜索词、结果、总数、`incomplete` 都留（按 `scope` 分键）—— 搜索配额 10 次/分钟，退回来不该白花一次 |
| 商店 / 复刻 | `App.tsx` `leaveDetailFor` | 从商店 / 复刻面板钻出来的详情，跳到整页时记住「下面那一层」；`popTo` 退回到同一深度就把弹层放回去，不再连退三层 |
| 切页签 | `App.go()` | 离开热门 / 星标时 `forgetPrefix` 清现场：切页签仍是「重新开始」，只有被路由顶掉才保留 |
| 切账号 / 锁屏 | `activate` / `lockVault` | 清 `searchview:`（按范围存、不分账号）；锁屏 `forgetAll()`，搜索结果里的私有仓库名不留在内存 |

**没改的（有意）**：从仓库列表进的详情，点「仓库主页」后退回仍是列表，不会弹出详情弹层 ——
弹层是导航时被 App 自己收掉的，退回去再弹出来会让人以为没退。商店 / 复刻那种「弹层里还压着弹层」
才还原，因为它们本身就是浏览现场。

验收：新增 `scripts/verify-backcontext.py`（18 条，反向验证两处：把热门的 `useKeptState`
改回 `useState` 挂 3 条；不记来源弹层挂 3 条）。

## v1.3.7 交付（收起 CapacitorHttp 的全局接管，预览版）

v1.3.6 为了让安卓的云盘通道走原生，开了 `plugins.CapacitorHttp.enabled`。
翻 `@capacitor/android` 的源码才发现这个开关的语义不是「启用插件」：

| 位置 | 实际行为 |
|---|---|
| `Bridge.registerAllPlugins()` | `CapacitorHttp` **无条件注册**，`request()` 随时可调 |
| `WebViewLocalServer.shouldInterceptRequest` | 读 `CapacitorHttp.enabled`，为 true 时把 WebView 内所有 http(s) 请求交给 `CapacitorHttpUrlConnection` |
| `CapacitorHttp.http()` | 不看 enabled，插件被调用就发 |

也就是说，开这个开关等于让 GitHub API、`Link` 分页、ETag 缓存、ZIP 下载一起走原生 ——
这些地方现在依赖 `fetch` 的 `Response`（头字段、`body` 流）。收窄成「只显式调
`CapacitorHttp.request()`」，云盘通道不受影响，其余请求保持原样。

验收：重跑 `verify-dav.py`（21）、`verify-desktop.py`（17）、单测 1644。
`android/app/src/main/assets/capacitor.config.json`（由 `cap sync` 生成）里不再有
`plugins` 段。

## v1.3.6 交付（云盘直存直取，预览版）

用户一句：「没有类似篡改猴一样直接保存/读取云盘的功能啊」。

此前的「云盘」是借系统「保存到」面板：选 Google Drive 就存进去，但每次都要走一遍
系统文件选择器，恢复时还要自己去云端翻文件。篡改猴的做法是**在应用里配一次 WebDAV**，
之后「上传 / 列表 / 下载」都是一下点击。这一版补的就是这一段。

| 项 | 板块 | 说明 |
|---|---|---|
| WebDAV 客户端 | `src/lib/webdav.ts` | 路径规范化、207 解析（兼容 `d:` / `D:` / 无前缀）、Basic 认证、错误码转人话、上传/下载/删除/列目录；不碰网络，传输由调用方注入 |
| 配置落盘 | `src/lib/dav-config.ts` | 地址/账号/目录存明文（随备份走），应用密码用保险库钥匙 AES-GCM 封过单独存、**不进备份** |
| 三端通道 | `src/lib/dav-send.ts` | 安卓 CapacitorHttp、Windows 主进程 `net.fetch`、浏览器 fetch；WebDAV 基本不发 CORS 头，前两条是能用的前提 |
| 面板 | `src/ui/DavPanel.tsx` | 备份面板第三个页签：配置 / 列表 / 恢复 / 删除；保存前先 PROPFIND 测连接 |
| 目录自动建 | `webdav.ts` | 首次填 `ghx` 时目录还不存在，测试连接顺手 MKCOL；上传遇到 409 也会补一次 |
| 桌面壳 | `electron/` | `ipcMain.handle('dav:request')` 用 `net.fetch` 转发，只放行 http/https |
| Android | `capacitor.config.ts` | 打开 `CapacitorHttp`（原生请求不发预检，能发 PROPFIND / MKCOL） |

**为什么浏览器里不保证能用**：WebDAV 服务器几乎都不返回 `Access-Control-Allow-Origin`，
预检过不去。桌面与安卓走原生请求绕开；浏览器里失败时给的是「被同源策略拦住，请在 App 里用」，
不甩 `Failed to fetch`。

**安卓的明文限制**：系统默认禁止 http 明文流量，局域网 NAS 需要 https 或反向代理；
坚果云 / Nextcloud / InfiniCLOUD 都是 https，不受影响。

验收：`scripts/verify-dav.py`（21 条，自带 `scripts/dav-mock.py`）、
`scripts/verify-desktop.py` 增加云盘通道 3 条。单测 1610 → 1644（`webdav.test.ts` 34 条）。
反向验证过：把 MKCOL 兜底关掉，配置页 4 条必挂。

## v1.3.5 交付（热门榜不再左右拖，预览版）

用户一句：「热门仓库的展示部分可以左右移动在更新1.31后」。

**根因不在热门页的代码，在 `.page` 的 overflow 简写。** `.page` 只写了
`overflow-y: auto`；按 CSS 规范，一个轴是 `auto` 时另一轴的 `visible` 会被计算成
`auto`，等于 `overflow: auto` —— 整块列表区横向也能滚。热门榜底部的「加载更多」
是 `.btn.block`（`width: 100%`）再叠 `margin: 0 16px`，100% 算的是父级 content 宽，
加上 32px margin 就比父级宽 32px；`.page` 的 `scrollWidth` 因此是 422 而不是 390，
能左右拖 32px。顶栏和底栏是 fixed，不跟着动，看起来就是「展示部分在左右移动」。

| 项 | 板块 | 说明 |
|---|---|---|
| 列表区锁横向 | 全局样式 | `.page` 显式 `overflow-x: hidden`，并写明原因（只写 `overflow-y` 会被算成两轴 auto） |
| 按钮不再越界 | 热门页 | 「加载更多」的左右留白挪到外层 `div` 的 padding，按钮宽回到「视口 − 32px」 |
| 横滑不再链到外层 | 语言条 | `.chips` 加 `overscroll-behavior-x: contain`；chips 自身仍是独立横向滚动容器，功能不变 |

验收：`scripts/verify-hotpan.py`（18 条）。
反向验证过：去掉 `overflow-x: hidden` 且把按钮改回 margin 写法，9 条必挂
（`scrollWidth 422 / clientWidth 390`、可横滚 32px、按钮右边缘 406 > 390）。

## v1.3.4 交付（Windows 桌面版 + 键盘不再盖住密码框，预览版）

用户提了两件事：「编写 exe 程序，也就是电脑版」与「解密密钥的密码输入键盘会挡住输入框导致看不见」。

| 项 | 板块 | 说明 |
|---|---|---|
| 弹层让开键盘 | 全局样式 | `.sheet` 是 `position: fixed; bottom: 0`，贴布局视口底边。全屏铺满（`decorFitsSystemWindows=false`）之后窗口不随键盘缩小、IME 只以 inset 上报；`.app` 用 padding 让了位，弹层一点没让，密钥密码框整个压在键盘下。现在 `--kb = max(--inset-ime, --vv-ime)`，弹层的 `bottom` 与 `max-height` 都读它 |
| visualViewport 兜底 | 全局 | 新增 `src/lib/keyboard.ts`：`innerHeight - vv.height - vv.offsetTop`，低于 120px 当地址栏伸缩，不算键盘；浏览器 / 桌面 / 老壳没有原生 inset 时顶上 |
| 焦点可见 | 弹层 | 键盘高度变化后，若正在编辑的框在 `.sheet` 里，等一帧 `scrollIntoView({ block: 'nearest' })` |
| Windows 桌面版 | 新增 `electron/` | Electron 33 壳：托管 `dist/`（127.0.0.1 临时服务，避免 `file://` 的 null origin 预检）、外链交系统浏览器、下载走「另存为」；窗口 1100×780，尺寸位置记在 userData |
| 桌面布局 | 样式 | `html[data-desktop]` 把内容列收到 860px，盖掉手机横屏的 `100%` |
| 桌面更新入口 | 设置页 | 桌面不自动更新：隐藏「更新通道 / 应用内下载」，只留「打开 Releases」 |
| 打包 | CI | 新增 `desktop` job（windows-latest），tag 时打 `ghx-<ver>-win-x64.exe`（portable 单文件）并挂到同一个 Release |

**为什么是 Electron 而不是 `docs/cross-platform.md` 里选的 Tauri**：那份方案选 Tauri 是为了 7 MB 体积，代价是写 Rust 壳、CI 多一条工具链，而且沙箱里没法把窗口真跑起来。这次先要「能用的 exe」：Electron 直接复用同一份 `dist/`，本地能开窗口截图验收，代价是 86 MB。要压体积再按原方案换壳 —— 前端只依赖 `window.ghxDesktop` 一个标记，换壳不动业务代码。

验收：`scripts/verify-keyboard.py`（19 条）、`scripts/verify-desktop.py`（14 条）。
键盘脚本做过反向验证：把 `.sheet` 的 `bottom` 改回 `0`，5 条必挂 —— 密码框底边 738px，键盘上沿 524px，正是用户截图里的样子。

## v1.3.3 交付（底栏融球，预览版）

用户贴了一套 metaball 原理（「不画边，画场」），要求底栏「改成类苹果这种」。

落地口径：选中块不再由 CSS 药丸绘制，改由一层 SVG 场叠加；形状在移动中被捏成药丸→球→药丸。

| 项 | 板块 | 说明 |
|---|---|---|
| 场叠加判定 | 底栏 | `feGaussianBlur(σ=6)` 把形状散成亮度场，`feColorMatrix` 只放大 alpha 通道（`a*22-8`），阈值 0.386 以上的像素留下。融合是阈值线在场上重划，不是两形状贴一起 |
| 形变 | 底栏 | 位置 easeInOutCubic；宽度整格→46px、高度再收 4px，中段是一颗液滴而不是变窄的方块 |
| 描边交接 | 底栏 | 动画期 `data-goo="moving"`，`.on::before` 只留 1px 描边与顶光（底色归 SVG），并在这段时间淡出；落位后淡回 |
| 几何来源 | 底栏 | 用 `offsetLeft/Width` 读真实布局，不猜 padding 与 gap；dock / float、旋屏、tab 数量变化都由 ResizeObserver 重排 |
| 降级 | 底栏 | 精简动效 / 兼容模式 / 系统 reduce-motion 三处直接落位；WebView 不认 filter 时退化成实心药丸 |

**做不到的部分（写清楚，免得下次又试一遍）**：σ=6 时两个等半径球的球心距超过约 16px 场就断开。一格宽 118px，所以「两球跨格相融、中间拉出细桥」在几何上不成立；硬放终点球会变成两个孤立的圆，硬留起点滴会变成挂在原地的残影。因此只做单体形变，不做跨格合并。

验收：`scripts/verify-metaball.py`（29 条，含反向验证：把 `canAnim` 置假，5 条必挂）。

## v1.3.2 交付（个人页翻译 + 仓库主页操作入口，预览版）

用户反馈：「翻译呢，还有具体仓库打不开操作界面」。两件事都属实：

| 项 | 板块 | 说明 |
|---|---|---|
| 个人页简介机翻 | 用户页 | `UserPage` 此前没接 `useDescTranslation`，仓库、星标、热门都翻了，唯独从别人主页看仓库是英文。现接同一套 `DescOptions` 与缓存，译文带「译」标 |
| 仓库主页「操作」入口 | 仓库主页 | `RepoPage` 只有 8 个 chip，Star / 编辑简介 / 归档 / 可见度 / 删除都在 `RepoDetailSheet` 里。动作行末尾加「操作」，复用同一个面板 |
| 面板权限用真实对象 | 仓库主页 | `onOpenActions` 把 `RepoPage` 拉到的 meta 传出去；路由里的对象可能来自 `makeRepo`，没有 `permissions`，panel 会误藏管理动作 |
| 行尾箭头 | 用户页 | 仓库行尾 `chevron`（朝下）改成 `arrowRight`，语义从「展开」纠正为「进入」 |

验收脚本：`scripts/verify-userpage.py`（13 条：译文 + 译标、进仓库、简介翻译、操作面板、他人仓库隐藏管理项、自己仓库保留管理项、关面板不跳页、无 JS 异常）。

## v1.3.1 交付（恢复现场不再落在「我的」页，正式版）

用户反馈：「打开的界面怎么是个人主页而不是个人仓库界面」。复盘结论：现场恢复把配置页也当成了「上次看到哪儿」。

| 项 | 板块 | 说明 |
|---|---|---|
| 裁切规则 | 恢复 | 新增 `restorableStack()`：从第一个配置页（`profile` / `settings` / `tokens` / `audit`）起整段丢掉，连压在它上面的子页一起 |
| 三处入口都过一遍 | 恢复 | 内存表写入（`saveWorkspace`）、落盘（`encodeWorkspace`）、读盘（`decodeWorkspace`）、切号恢复（`activate`）四处统一裁切 |
| 老存档兜底 | 恢复 | 1.3.0 存下的 `[{kind:'profile'}]` 读回来直接是空栈，升级后不需要清数据 |
| 内容页不受影响 | 恢复 | 仓库 / 代码 / Issue / PR / 通知照常恢复；裁完为空才回仓库列表 |

验收脚本：`scripts/verify-restore.py`（8 条：进我的 → 切走 → 切回、落盘无 profile、老存档重载、仓库现场仍在、无 JS 异常）。做过反向验证：把 `restorableStack` 改回恒等，脚本在「切回主账号」一项必挂。

## v1.3.0 交付（热门翻页 + 搜索记录，正式版）

用户原话：「搜索记录做一下，还有热门仓库预加载 30 个但是我还想看更多怎么办呢，优化一下，继续找逻辑问题修复，然后发布正式版」。

| 项 | 板块 | 说明 |
|---|---|---|
| 热门加载更多 | 热门 | 底部按钮按 30 一页往后取；每页内部按日均涨星排，不在整表重排（已看过的位置不该每点一次跳一次） |
| 翻页现场 | 热门 | 追加的条目存 `hotCache` 的内存层（不落盘）：热门页签条件渲染、切走就卸载，不存的话翻三页一切 tab 就退回 30 条 |
| 搜索记录 | 热门 | 回车 / 点开结果才记，中间态不记；8 条封顶、去重、置顶；按 tokenId 分开 |
| 搜索翻页 | 热门 | 搜索结果同样支持加载更多；按 GitHub 的 1000 条硬上限收手 |
| 切换组合时复位 | 热门 | 切时间段/语言后 `page`/`hasMore` 跟着换，否则从「已翻到底」切过来会永久失去加载更多 |
| 刷新丢现场 | 热门 | `fresh` 刷新时 `dropHotMore`，旧榜单的第 2 页不会挂到新榜后面 |

验收脚本：`scripts/verify-hotmore.py`（22 条：30→60→90→95 逐页、切页签保留、到底收手、回车记账、中间态不记、清空）。

## v1.2.4 交付（返回层级修正）

用户反馈：「部分退出不会回到上一级」。查出来不是一处，是三类：

| 项 | 板块 | 说明 |
|---|---|---|
| 详情记得来源 | 商店 / 复刻 / 详情 | 详情弹层新增「从哪进来」；商店点应用、复刻列表点复刻，关掉回那一层。此前一律收起，白退一层 |
| 详情改栈 | 详情 | `detailStack: {repo, back}[]`：商店 → 详情 A → 复刻 → 详情 B 能逐层弹回。单值状态会让 B 覆盖 A 的来源，两层互相指、来回鬼打墙 |
| 复刻面板独立数据源 | 复刻 | 从复刻里钻进详情会把 `detailRepo` 换成复刻仓库，退回面板会变成列「复刻的复刻」。现在面板握着自己的 `forksRepo` |
| 面板内部层级 | 详情 / 密钥 / 备份 / 代码 | 编辑简介、删除确认、操作排序、密码闸门、恢复摘要、文件操作面板、查找栏：返回先退内层，再关面板 |
| 页内弹层接返回栈 | Issue / PR / 个人页 / 星标 | 高级筛选、关注列表、星标文件夹：第一下只收面板，仍停在原页面 |
| 通知线程 | 通知 | `sheet='thread'` 纳入返回栈。此前按返回直接退通知页，线程面板还浮在上面 |
| 关弹层四条路统一 | 全局 | X / 遮罩 / 物理返回 / Esc 都走 `closeSheetTo`，退到哪层由来源决定，顺带清理不再需要的对象 |
| 退回不重来 | 商店 / 复刻 / Issue / PR | `useKeptState` + `useKeptScroll`：搜索词、平台筛选、滚动位置、上次列表留在会话缓存里。从详情退回商店不用重新筛一遍，复刻面板不转骨架，仓库内切页签回来筛选还在 |

验收脚本：`scripts/verify-layerback.py`（37 条：商店→详情→商店；A→复刻→B→复刻→A→商店；编辑态、Issue 筛选、密钥闸门逐层退；商店搜索词/滚动位置回来后仍在；复刻列表不重拉；Issues 切页签条件不丢）。
旧的 `scripts/verify-backkey.py` 第 3 项断言同步改成「详情 → 商店 → 热门」的新语义。

## v1.2.3 交付（数据可携带 + 主副密钥）

| 项 | 板块 | 说明 |
|---|---|---|
| 备份与恢复 | 设置 | 导出 `.json`：偏好设置 + 账号 + 置顶；文件名 `ghx-backup-<账号>-<时间>.json`；恢复先显示摘要，再按合并 / 覆盖写回，完成后重载页面 |
| 存到云盘 | 设置 → 备份 | 原生端用 `ACTION_CREATE_DOCUMENT`（SAF）弹系统「保存到」面板，可直接选 Google 云端硬盘；读取用 `ACTION_OPEN_DOCUMENT`，2 MB 上限 |
| 密钥随备份走 | 设置 → 备份 | 勾选后必须设导出密码，整块 PBKDF2(210k)+AES-256-GCM 加密；文件里无明文、无法在不解密的情况下数出密钥条数 |
| 主 / 副密钥 | 令牌保险库 | `secrets2` 第二加密区；副密钥直接显示，主密钥过「查看密码 / 启动口令」闸门后显示，2 分钟自动遮住 |
| 查看密码 | 设置 → 安全 | PBKDF2-SHA256 存盐与哈希，可设 / 改 / 清；与启动验证互不替代 |
| 多账号隔离 | 星标 / 热门 / 仓库 | 切号清空会话星标标记；星标页先清列表再拉、请求序号挡旧响应；热门页复位搜索词与点星状态；客户端缓存按 baseUrl 校验 |

验收脚本：`scripts/verify-backup.py`（导出→校验文件→错密码拒绝→覆盖恢复→重载后主题生效）、
`scripts/verify-secrets.py`（副密钥直显 / 主密钥过闸门 / 重开再遮）、
`scripts/verify-multiaccount.py`（坏令牌账号必须空列表 + 明确 401，切回原账号数据恢复）。

> v1.2.2 实际发的是另一批（星标文件夹、详情操作排序、下载面板防遮挡），已在 v1.2.2 预发布里。
> 下面这组可用性改动做完后没赶上发版，与本版一起进包。

## 并入 v1.2.3 的可用性补课（原计划 v1.2.2，未单独发版）

| 项 | 板块 | 说明 |
|---|---|---|
| 回到顶部 | 全局 | 滚过一屏浮出按钮，点一下平滑回顶；换页签自动收起。捕获阶段监听 `.page`，只挂一份 |
| 评论分页 | Issue / PR | 首屏取最后一页（最新 100 条），「加载更早」往前翻并把旧的插到最上面 |
| 热门榜阅读 | 热门 | 描述两行、排名对齐、计数与标签分层、骨架写明在拉 30 个；预取提前到首屏请求发起时 |
| 筛选栏计数 | 仓库 | 「全部 44」拆成标签 + 小号计数，不再读成一个词 |

## v1.2.1 交付（深化，不新开板块）

| 项 | 板块 | 说明 |
|---|---|---|
| 私有仓库图片 | 自述 / Issue / PR / 发行版 | `<img>` 带不了令牌，改走 `contents` API 取字节换 `blob:`；失败或 4 秒超时才走，公开图零成本 |
| Issue 动态 | Issue | 标签、指派、关闭原因、改名、引用、合并译成人话；默认最近 8 条 |
| PR 对话区 | PR | 补上普通评论列表与评论框（此前只有描述/提交/审核），并复用同一份动态 |

## 功能池

按「能不能只靠现有 REST 做完」分成两堆。排序大致按性价比，不是优先级承诺。

### A. 纯 REST，不需要新依赖

| 功能 | 价值 | 成本 | 卡点 / 备注 |
|---|---|---|---|
| **提交列表分页** | 中 | 小 | 现在固定最近 30 条，`Link` 头已经能读，只差界面 |
| **通知线程直读** | 中 | 中 | 现在只能跳到 Issue/PR 详情，多一次跳转 |
| **搜索命中行高亮** | 中 | 小 | 代码搜索返回的是文件路径，要再拉一次内容定位 |
| **README 目录** | 中 | 小 | 长 README 抽标题生成锚点，跳转 |
| **仓库列表置顶/收藏** | 中 | 小 | 纯本地（KV），给几个常用仓库钉到最上面 |
| **多账号并行工作区** | 高 | 大 | 现在一次只能激活一个令牌，切换会清路由栈；要做并行得把 client 从单例改成池 |
| **批量操作扩展** | 中 | 中 | 现在只有可见度；可以扩到归档、加话题、加主题 |

### B. 卡在别处，短期做不了

| 功能 | 卡在哪 |
|---|---|
| Discussions、Projects、置顶仓库（pinned） | **只有 GraphQL**。现在整套是 REST，要新增 GraphQL 客户端、分页（cursor）、错误模型，属于另一条技术线 |
| 代码扫描 / Dependabot 告警 | 需要 `security_events` scope，`classic` PAT 默认没有，细粒度令牌要单独勾；大多数用户开不出来 |
| 上传发行版附件 | `uploads.github.com` 的预检不放行 `Content-Type`（带 `Authorization` 时 200，再加 `Content-Type` 就 400 且没有 `ACAO`），WebView 路线确实不通；但**自写原生流式上传不受 CORS 管辖**，技术上可行，代价是 SAF 选文件 + 前台服务 + 进度与重试。本版不做，不属于「做不了」 |
| 登录 GitHub Copilot | PAT 不被接受（`api.githubcopilot.com` 回 400），GitHub Models 已于 2026-07-30 停服。替代方案是自带 OpenAI 兼容通道，见下方 |
| AI 写操作 | 见 [`docs/ai-plan.md`](docs/ai-plan.md)，要先做动作框架与确认链路 |

## 功能池已清空

v0.7.4 → v0.7.6 把 A 类七项全部做完：提交分页、README 目录、仓库置顶、通知直读、搜索高亮、批量扩展、多账号并行工作区。

v0.7.7 补上多账号的最后一块：**同一条动作可以一次作用到多个账号**（star / 复刻），并把「账号归属探测没写回」这个存量 bug 修掉 —— 在它修好之前，首个导入的账号永远停在「未校验」，复刻归属、「你」标记这些判断都在退化。

v0.7.8 把下载这条线收成一处：**检查更新的安装包 / 任意仓库的发行版附件 / 仓库源码 ZIP** 之前是三段各写各的候选与探活，现在共用同一个面板 —— 同一张线路表、同一次测速、同一套失败换线。新增「应用内下载」：原生插件用 `HttpURLConnection` 边下边写，落到 App 私有下载目录，再经 FileProvider 交给系统安装器；默认仍是「交给浏览器」，因为后者不需要额外授权。

v0.7.9 修的是「看得见但点不动」：自述解析器此前把 `[文字](地址)` 压成纯文字，地址当场丢掉，整篇 README 一个可点链接都没有；表格单元格更早在解析阶段就被清洗，格子里的链接与 `代码` 连格式都留不下。现在块上多挂一份 `spans`（纯文本 `text` 原样保留，翻译与摘要逻辑一行没改），渲染层解析成 `<button class="md-link">`，外链走系统浏览器、`#锚点` 滚到对应标题、相对路径按自述所在目录算并套加速前缀。顺带补了自述的表格渲染（此前 `renderBlock` 没有 table 分支，README 表格直接消失），浅色主题正文加深 20%，Issue / PR 列表加翻页，星标去掉 150 硬上限。

v0.8.0 加的是「从别处带一个地址进来」这条入口：切回前台时读一眼剪贴板，能认成 GitHub 仓库 / issue / PR / 代码目录 / 提交就跳过去，冷启动同样生效。**Android 10 起系统禁止后台应用读剪贴板**，所以读的时机只能是回前台那一下，做不到常驻监听 —— 这一点写在设置页里，不装作能做到。去重只落一个指纹（djb2 + 长度），不存原文；令牌类内容连指纹都不写。有弹层、正在编辑、未解锁这三种情况主动放弃，不打断手上正在输的东西。

v0.8.1 把热门从登录墙后面放出来：榜单是公开数据，不该先导入令牌才给看。改法有两处 —— 一处是架构上的，没令牌时界面拿不到 `GitHubClient`，热门页直接不发请求，现在补一个空令牌的游客客户端专门读公开数据；另一处是协议上的，请求头此前无论有没有令牌都写 `Authorization: Bearer ${token}`，空令牌就变成 `Bearer `（后面什么都没有），GitHub 见到它回的是 401 Bad credentials 而不是当匿名处理，现在没令牌彻底不带这个头。游客只读，star 按不了也直接收起，榜单单独按 `anon` 存一份缓存，不与任何账号的快照混用。

v0.8.2 重做底栏的玻璃：底色从「页面色 tint」换成白色低透明度（浅色 0.1 / 深色 0.075），并把模糊锁在 12px（三档 10/12/16）。关键在于发现「不透」不是 alpha 的问题 —— 用页面底色做 tint 时合成色与底色对比度只有 1.03:1，眼睛直接判定这里没有东西；同时背后那层压暗写到了 0.5 黑，滚过的正文被压成一片黑，玻璃再薄也只能透出黑。压暗降到 0.1、tint 改白之后，像素采样才真的随滚动位置变化（差 2.5 级；换成不透明黑底时两次采样完全相同）。边缘按液态玻璃处理：不要边框、不要整圈镜面环、不要内阴影硬线，朝内容一侧换成渐变模糊遮罩，内容进入底栏先变淡再变糊。

v0.8.3 修下载线路的两个毛病。一是**候选太少**：能吃发行版资产的代理只列了两个，加上当前镜像与官方最多四条，去掉重复后常见只剩三条；实测 ghproxy.imciel.com（1.07s）、gh-proxy.com（2.33s）、ghfast.top（3.28s）、ghproxy.net（3.46s）对同一个 APK 都回 `200` 且长度与发布包一致，于是补到四条，总数 6 条。二是**官方直连抢第一**：探针只拉 256 KB，测的是建连与首包，官方直连在这一段常年最快，但几百 KB 之后的吞吐会掉下来 —— 用户看到「官方最快」选了它，几 MB 的包下到一半变成几 KB/s。现在 `rankRoutes` 先分档（代理 0 / 官方 1）再比速度，官方只在代理全挂时被选中；面板也不再在测速过程中从六行缩成两行（原实现按「已测结果」渲染，测完一条少一行）。顺带给仓库行加 `APK` / `EXE` 标记：列表接口不含发行版资产，只能逐仓库查 `/releases`，所以按「只查当前列表、查过存 24 小时、并发 3、游客不查」来做，一页 25 个仓库 25 次请求，有令牌（5000/小时）扛得住 —— 这个判断在 v0.8.4 被推翻，改成一次 GraphQL 批量。

v0.8.4 把「标出有没有安装包」的成本从「一页 25 次请求」压到 1 次。列表接口不带发行版资产，v0.8.3 是逐仓库补 `/releases`，翻二十页就把 5000/小时的令牌额度烧光，多账号更糟。GraphQL 允许把多个查询用别名并进一次请求：25 个别名实测 cost 仍是 1 点、0.77 秒，`NOT_FOUND` 只影响对应别名（返回 `null` 并在 `errors[].path[0]` 指出是哪个）。更关键的是 GraphQL 有**独立的 5000 点/小时**（`/rate_limit` 里 `graphql` 与 `core` 是两个 resource，实测 core 用了 33 时 graphql 仍是 0），所以这条链路现在完全不占 REST 的额度。因此新增 `src/lib/graphql.ts` 专做这件事，`GitHubClient.graphql()` 只管发请求。空结果也写 24 小时缓存 —— 「这个仓库没有安装包」同样是有用的结论，否则没包的仓库每次进列表都会被重问。镜像站没有 `/graphql`，`graphqlUrl` 返回 `null`，整批交给原来的逐条路径；批量里某一批抛错也只影响那一批。

**剩下的都做不了**，不是排期问题：
- 只差 GraphQL（Discussions / Projects / Star Lists / pinned / 逐行 blame / PR draft→ready）。**通道本身已实测放行**：`api.github.com/graphql` 的预检回 `204` 且带 `access-control-allow-origin: *`，实际 `POST` 也带同一个头，所以 WebView 里发得出去。真正的工作量在 cursor 分页与另一套错误模型，属于「大但可做」，不在这条红线上
- 需要服务端（OAuth Web Flow / GitHub App / Webhook / FCM 推送）
- 需要额外 scope 或没有 CORS（`security_events` 告警、发行版附件上传）
- AI 写操作见 `docs/ai-plan.md`，要先做动作框架；跨平台见 `docs/cross-platform.md`，等平台范围确认

真要继续往前，方向是那两份独立计划，而不是这个功能池。
