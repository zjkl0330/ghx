# 官网源文件

这一份就是 <https://zjkl0330.github.io/ghx/> 的源文件，和 App 源码在同一个仓库里，
一起版本化。

关于页的文案（作者、免责声明、官网地址）和这里必须对得上，
`src/lib/__tests__/about.test.ts` 会盯着作者名、作者介绍和官网地址三处，改一边忘了另一边会直接红。

## 发布方式

不需要手动发布：`.github/workflows/pages.yml` 在 `site/` 有改动并 push 到 `main`
时自动执行，把本目录（去掉这份 README）作为 artifact 交给 GitHub Pages。
仓库 Settings → Pages 的 Source 要选 **GitHub Actions**，不是「Deploy from a branch」。

想强制重发一次，去 Actions 里对 `pages` 工作流点 Run workflow。

站点挂在 `/ghx/` 子路径下，所以页面里的资源引用全部写成相对路径；以 `/` 开头会跑到
根域名去 404。只有 `canonical`、`og:url`、`og:image` 三处必须写绝对地址，分享卡抓不到
相对路径。

```
index.html            单文件：CSS 内联，没有 JS、没有统计脚本
assets/ghx-logo.svg   底板 + 标记合成（打包用的图标另有一套，见 src/assets/icon/）
assets/ghx-touch.png  180×180，iOS 加到桌面用
assets/og.png         1200×630 社交分享图
assets/avatars/       两位作者的头像（App 内那份在 src/assets/avatars/）
assets/shots/         docs/screenshots 压到 420px 宽，三张
```

改版时注意：

- 首屏那张截图用 `.frame` 裁到 556px 高，换图要确认裁切位置仍然好看；
- 860px 以下右侧长截图会被隐藏，否则标题会被顶到第二屏，改首屏高度时顺手看一眼 390px；
- 手机端「界面」一节是横向滑动（`scroll-snap`），不是三张竖着排；
- 页面永远白底（`color-scheme: light`），不跟随系统深色 —— 这是刻意跟 App 的浅色主题对齐，
  要改风格就一起改 `src/styles/theme.css` 的浅色变量。
