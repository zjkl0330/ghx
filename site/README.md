# 官网源文件

这一份就是 <https://zjkl0330.github.io> 的源文件，放在 App 仓库里一起版本化：
关于页的文案（作者、免责声明、官网地址）和这里必须对得上，
`src/lib/__tests__/about.test.ts` 会盯着作者名、作者介绍和官网地址三处，改一边忘了另一边会直接红。

发布方式：把本目录的内容推到 `zjkl0330.github.io` 仓库 `main` 分支的**根目录**
（GitHub Pages 从分支根目录构建）。用户站点的仓库名必须是 `<用户名>.github.io`，
换名字会变成项目页、路径多一层。

```
index.html          单文件：CSS 内联，没有 JS、没有统计脚本
assets/ghx-logo.svg 底板 + 标记合成（打包用的图标另有一套，见 assets/icon/）
assets/ghx-touch.png  180×180，iOS 加到桌面用
assets/og.png       1200×630 社交分享图
assets/avatars/     两位作者的头像（App 内那份在 src/assets/avatars/）
assets/shots/       docs/screenshots 压到 420px 宽，三张
```

改版时注意：

- 首屏那张截图用 `.frame` 裁到 556px 高，换图要确认裁切位置仍然好看；
- 手机端「界面」一节是横向滑动（`scroll-snap`），不是三张竖着排；
- 页面永远白底（`color-scheme: light`），不跟随系统深色 —— 这是刻意跟 App 的浅色主题对齐。
