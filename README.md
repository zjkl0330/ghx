# ghx

<p align="center"><b>简体中文</b> · <a href="./README.en.md">English</a></p>

> **持续更新中。** 最低保持每周一更的节奏；当前版本 **2.0.4 正式版**。
>
> 如果你在用 ghx，欢迎到「我的 → 反馈与建议」说说遇到的问题和想要的功能 —— **你的建议便是我最大的动力！**
>
> 也欢迎加入 **QQ 群 1031539131** 一起交流使用问题和功能想法。
>
> 感谢 **腾讯 WorkBuddy** 与 **Trae** 在开发、排查和文档整理过程中的帮助。

Android 与 Windows 上的 GitHub 本地控制台。不给网页版当壳，直接调 REST API，所以 **github.com 打不开的时候它照样能用**。

<p align="center">
  <img src="docs/screenshots/01-repos.png" width="246" alt="仓库列表：浅色主题，简介已机翻，底栏是悬浮的磨砂玻璃胶囊" />
  <img src="docs/screenshots/03-stars.png" width="246" alt="星标：列表 / 按语言两种看法" />
  <img src="docs/screenshots/04-hot.png" width="246" alt="热门：今日 / 本周 / 本月，按日均涨星排序" />
</p>

<p align="center"><sub><b>仓库</b>（英文简介自动翻成中文，行尾标「译」）· <b>星标</b> · <b>热门</b></sub></p>

## 项目状态

| 项目 | 说明 |
|---|---|
| 当前版本 | **2.0.4（正式版）** |
| 更新节奏 | **最低每周一更** |
| 反馈入口 | App →「我的」→「反馈与建议」 |
| 交流群 | QQ 群 **1031539131** |
| 仍然保留 | 源码、Release、Apache-2.0 许可 |

第三方翻译通道、下载加速站、应用目录和 GitHub API 都不由本项目控制，随时可能变化；遇到失效欢迎反馈。

反馈会尽量看。项目保持最低每周一更，你的建议便是我最大的动力。表单可填称呼、内容和一张截图，邮箱选填；提交后可在[官网反馈墙](https://zjkl0330.github.io/ghx/feedback.html)看到（邮箱不会公开）。接口与部署说明见 [workers/feedback](./workers/feedback/README.md)。

也欢迎加入 QQ 群 **1031539131**，和其他用户一起交流使用问题、反馈建议。

## 能做什么

- **账号与安全**：多 PAT 加密保险库、可选启动验证、令牌体检、审计日志、加密备份与恢复。
- **仓库与文件**：列表 / 搜索 / 排序 / 置顶、新建与改信息、批量可见度 / 归档 / 话题、代码浏览与编辑、提交历史、分支标签、发行版、源码 ZIP。
- **浏览与阅读**：Markdown 自述与目录、代码与图片预览、个人主页与主页自述、星标、热门榜单、简介与自述机翻。
- **协作**：Issue、PR 与审核、评论、标签、里程碑、通知、Gist。
- **流水线与发行版**：Actions 运行 / 手动触发 / 日志 / 产物，发行版与 APK 下载。
- **多端**：Android、Windows 桌面、实验性手表版；鸿蒙 NEXT 仍在适配，没有可安装包。

完整功能清单见 [FEATURES.md](./FEATURES.md)，详细使用说明见 [docs/USAGE.md](./docs/USAGE.md)。

## 安装

- **Android**：从 [Releases](https://github.com/zjkl0330/ghx/releases) 下载 `ghx-<版本>-debug.apk`，要求 Android 6.0+（minSdk 23）。
- **国内镜像**：GitHub 下载不完整、手机提示「安装包已损坏」时，用 [feedback.zjkl.qzz.io/apk/2.0.4](https://feedback.zjkl.qzz.io/apk/2.0.4)，同一个包（21.4 MB）。
- **内置加速站**：首次启动自带 6 个实测可用的加速站（自建 Cloudflare Workers：`gh.zjkl.dpdns.org` / `gh.zjkl0330.dpdns.org`，以及 `ghproxy.net`、`gh-proxy.com`、`gh-proxy.org`、`ghproxy.monkeyray.net`）；自建源码仓库见 [zjkl0330/hosts](https://github.com/zjkl0330/hosts)，也可以在设置里自己增删改。
- **Windows**：从 [Releases](https://github.com/zjkl0330/ghx/releases) 下载 `ghx-<版本>-win-x64.exe`，单文件免安装，要求 Windows 10 / 11 x64。
- **官网**：[zjkl0330.github.io/ghx](https://zjkl0330.github.io/ghx/)，安装包仍只从 Releases 取。

打开即用，不设口令。要加锁去「设置 → 安全 → 开启启动验证」，口令至少 8 位，忘了无法找回。

## 安全边界

- **不是 GitHub 官方产品**，与 GitHub, Inc. 没有隶属、合作或背书关系。
- **令牌只存本机**：PAT 以 AES-256-GCM 密文落盘，没有后端、没有遥测。
- **写操作不可撤销**：删除仓库、公开转私有、归档、覆盖文件、发布或删除发行版，按下去就是真的改了你的账号。
- **第三方依赖不保证可用**：翻译、加速站、应用目录和 GitHub API 随时可能变。

## 项目文档

- [README.en.md](./README.en.md)：English introduction
- [docs/USAGE.md](./docs/USAGE.md)：界面、返回键、缓存、省令牌、自述阅读、更新与安全边界
- [FEATURES.md](./FEATURES.md)：完整功能清单（面向维护者）
- [docs/BUILD.md](./docs/BUILD.md)：本地构建、版本与发布
- [workers/feedback](./workers/feedback/README.md)：反馈 Worker 的接口格式与部署
- [docs/HANDOVER.md](./docs/HANDOVER.md)：交接、签名、CI 与验收
- [AGENTS.md](./AGENTS.md)：目录地图、核心机制、硬约束与踩过的坑
- [ROADMAP.md](./ROADMAP.md)：历史规划与未完成项
- [RULES.md](./RULES.md)：交付形态与行为守则

## 赞赏

如果 ghx 帮到了你，可以扫码请我喝杯可乐。完全自愿，不打赏也照样每周更新。

<p align="center"><img src="docs/assets/reward.png" width="220" alt="白的赞赏码"></p>

## 许可

代码以 [Apache License 2.0](./LICENSE) 发布，版权与免责条款见 [LICENSE](./LICENSE) 与 [NOTICE](./NOTICE)。2.0.4 及更早的发行版仍按 MIT 协议；从下一个版本起，源码与新发行版统一为 Apache-2.0。

界面默认字体为 **OPPO Sans 4.0**，随包内置、不联网可用；字体版权归 OPPO 广东移动通信有限公司所有，按 [OPPO Sans 字体许可](licenses/OPPO%20Sans%204.0.txt)随本软件原样分发。

GitHub 名称与 Octocat 图形是 GitHub, Inc. 的商标，本项目只在描述用途时提及，不表示任何隶属关系。
