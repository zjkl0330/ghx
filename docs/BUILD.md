# ghx 构建与发布

> 保留给仍想自行构建最后代码（2.0.1 预发布 / 2.0.0 稳定版）的人。项目已停止维护；完整签名、CI、发版细节见 [HANDOVER.md](./HANDOVER.md) 与 [AGENTS.md](../AGENTS.md)。

## 本地构建

```bash
pnpm install
pnpm test                 # 单元测试
pnpm build                # 类型检查 + 打包
pnpm cap:sync             # 同步版本号到 gradle 并 cap sync

cd android && ./gradlew assembleDebug
```

产物在 `android/app/build/outputs/apk/debug/app-debug.apk`。

需要 JDK 21（Capacitor 7 的硬要求）与 Android SDK 35。

版本号只在 `package.json` 维护一处，`scripts/sync-version.mjs` 会把它同步成 gradle 的 `versionName` 与 `versionCode`（`major*10000 + minor*100 + patch`）。

CI 在 `.github/workflows/build-apk.yml`：push 到 main 出 artifact，打 `v*` tag 自动发 Release 并附 APK 与 Windows 安装包。

**产物在哪看**：打开某次运行（Actions → 点进去），页面顶部就是一张表，写着版本、三个包各自多大、
该装哪个；表格下面的 **Artifacts** 区按包分开列（`-android` / `-watch` / `-windows`），
一个 zip 里就一个文件，解压即得安装包。GitHub 只允许把 Artifacts 打包成 zip 下载，
点不出裸文件 —— 想要点一下直接下载，去 [Releases](https://github.com/zjkl0330/ghx/releases)。

![运行页面的产物清单](screenshots/ci-run-summary.png)

只有打 `v*` tag 才会生成 Release；普通提交的包只在这页留 30 天。

## 版本与发布

每改一次就推进一个补丁位，补丁位满 10 进次版本，每次推进都直接发 Release：

| 当前 | 下一次 | 说明 |
|---|---|---|
| 0.4.0 | 0.4.1 | 补丁位 +1 |
| 0.4.8 | 0.4.9 | 补丁位到 9 |
| 0.4.9 | 0.5.0 | 补丁位满 10，进位归零 |
| 0.9.9 | 1.0.0 | 次版本同样满 10 进主版本 |

```bash
pnpm version:bump                                   # +0.0.1，同时同步 gradle
pnpm test && pnpm build
git add -A && git commit -m "feat: ..."
git tag -a "v$(node -p "require('./package.json').version")" -m "ghx $(node -p "require('./package.json').version")"
git push origin main --tags
```

tag 一推，CI 自动构建 APK、校验签名指纹（不匹配直接失败）、生成 Release 并附两个安装包。

默认发出来的是**预发布**（Pre-release）：不占用 `/releases/latest`，正式通道的用户收不到提示。要发**正式版**，在 tag 注解里加一行 `<!-- release: stable -->`（HTML 注释，页面上看不见），CI 会取消 Pre-release 勾选并把 `latest` 指过去：

```bash
# notes.txt 里含 <!-- release: stable -->
git tag -a "v$(node -p "require('./package.json').version")" -F notes.txt
git push origin --tags
```

客户端「更新通道」选正式版时查 `/releases/latest`，选测试版时查 `/releases` 列表并按版本号取最高（同号正式版优先于预发布）。
