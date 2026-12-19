# feedback Worker

ghx「我的 → 反馈与建议」的后端。Cloudflare Workers + KV，单文件、无第三方依赖。

客户端默认请求自定义域名 `https://feedback.zjkl.qzz.io/api/feedback`，网络层失败时自动回退到
`https://feedback.zjkl0501.workers.dev/api/feedback`（`workers.dev` 在国内常被挡，所以主地址走自己的域名）。

## 接口

### `POST /api/feedback`

客户端提交一条反馈。CORS 对所有来源开放，方便 Android WebView / 桌面 / 手表共用。

```json
{
  "message": "希望加一个夜间模式",
  "name": "小明",
  "email": "me@example.com",
  "image": "data:image/jpeg;base64,...",
  "version": "2.0.4",
  "platform": "android",
  "source": "ghx"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `message` | 是 | 4–2000 字；超长服务端会截断 |
| `name` | 否 | 称呼，最多 40 字，空字符串会被丢掉 |
| `email` | 否 | 最多 200 字；填了就会校验格式，用来回信 |
| `image` | 否 | 单张图片的 data URL，只收 JPEG / PNG / WebP，base64 部分不超过 1.5M 字符 |
| `version` | 否 | 客户端版本，最多 40 字 |
| `platform` | 否 | `android` / `web` / `desktop` / `watch` 等 |
| `source` | 否 | 固定 `ghx`，方便以后接别的客户端 |

客户端会把图片缩到最长边 1440、压成 JPEG 再发，原图不离开设备；服务端只做格式与体积校验。

成功：

```json
{ "ok": true, "id": "8f2c…" }
```

失败：`400`（JSON / 长度 / 邮箱 / 图片不合法）、`413`（请求体超过 3MB）、`429`（同一 IP 60 秒内重复提交）。

### `GET /health`

```json
{ "ok": true }
```

### `GET /api/feedback?limit=30`

管理员查看最近反馈，二选一鉴权：

```
Authorization: Bearer <ADMIN_KEY>
```

或浏览器里直接带查询参数 `?key=<ADMIN_KEY>`。

没设置 `ADMIN_KEY` 时这个接口返回 404。返回按时间倒序的数组，列表里**不含图片本体**，只有 `hasImage`：

```json
{ "ok": true, "items": [{ "id": "…", "message": "…", "name": "小明", "hasImage": true, "createdAt": "…" }] }
```

### `GET /api/feedback/public?limit=100`

官网反馈墙用，不需要 key。只返回称呼、内容、图片标记与时间，**不含邮箱、版本、平台、UA、地区**：

```json
{ "ok": true, "items": [{ "id": "…", "name": "小明", "message": "…", "hasImage": true, "createdAt": "…" }] }
```

`limit` 上限 500。配图走 `GET /api/feedback/:id/public-image`，同样是公开的。

### `GET /api/feedback/:id/image`

取某条反馈的配图，同样需要 `ADMIN_KEY`（Header 或 `?key=`）。返回原始图片字节，`404` 表示没有图或已过期。

### `GET /admin`

网页版收件箱：`https://feedback.zjkl.qzz.io/admin?key=<ADMIN_KEY>`。

- 卡片列出称呼、时间、版本 / 平台、内容、邮箱、配图；
- 图片按需加载，不拖慢列表；
- 没带 key 时显示一个输入框，交给浏览器记住，不写入 KV。

### 管理员自检

- `POST /api/telegram-test?key=<ADMIN_KEY>`：往频道发一条测试消息，返回 Telegram 的原始响应。
- `GET /api/telegram-last?key=<ADMIN_KEY>`：最近一次推送结果（`ok` / `status` / `kind` 是 `text` 还是 `photo` / `detail`），保留 1 天。

新反馈推送失败不会影响提交，只会写进 Worker 日志；这两个接口用来快速确认 bot 与频道还通。

## 存储

- KV binding：`FEEDBACK_KV`
- namespace：`ghx-feedback`，id `ad768875e1654873b0e67ef5b7b276aa`（在 `wrangler.toml` 里）
- 账号 id：`e7fbd632e8b0ebfdfc6fab38f9323ceb`（bai account）
- 反馈保留 180 天；限流 key 保留 60 秒；图片单独存 `img:<id>`，与反馈同寿命
- 不存 IP；只存 `country`、截断后的 UA、版本与平台

换账号部署时，先在 Cloudflare 建一个同名 KV namespace，把 `wrangler.toml` 里的 `account_id` 与 `id` 换掉。

## 部署

需要一个有 **Workers Scripts: Edit** 与 **Workers KV Storage: Edit** 权限的 Cloudflare API Token。

```bash
cd workers/feedback
export CLOUDFLARE_API_TOKEN=...
npx wrangler@latest deploy

# 设置管理员 key，之后才能看反馈与收件箱
npx wrangler@latest secret put ADMIN_KEY

# 可选：新反馈直接推到 Telegram
npx wrangler@latest secret put TELEGRAM_BOT_TOKEN
npx wrangler@latest secret put TELEGRAM_CHAT_ID
```

Telegram 推送是「顺手通知」，不是存储：没配 secrets 就跳过；推送失败也不影响反馈已经写进 KV，
客户端照样收到 `{"ok":true}`。有配图时走 `sendPhoto`（图片随消息上传），没有配图走 `sendMessage`。
当前部署已配置 bot 与频道，具体值只存在 Worker secrets 里，不进仓库。

## 自定义域名

已绑定 `feedback.zjkl.qzz.io`（zone `zjkl.qzz.io`，id `20017d328e93a1ccd3a3b3417b42589e`）。

绑定用的是 Workers Custom Domains 接口，**方法是 `PUT`**（不是 `POST`，写成 POST 会返回
`10405 Method not allowed for this authentication scheme`）：

```bash
curl -X PUT "https://api.cloudflare.com/client/v4/accounts/e7fbd632e8b0ebfdfc6fab38f9323ceb/workers/domains" \
  -H "Authorization: Bearer $CF_TOKEN" \
  -H "Content-Type: application/json" \
  --data '{"zone_id":"20017d328e93a1ccd3a3b3417b42589e","hostname":"feedback.zjkl.qzz.io","service":"feedback","environment":"production"}'
```

也可以面板操作：Workers & Pages → `feedback` → Settings → Domains & Routes → Add → Custom domain。
Cloudflare 会自动建 DNS 记录并签发证书，绑好后 `https://feedback.zjkl.qzz.io/health` 返回 `{"ok":true}`。

客户端已经按这个地址发请求；没绑好或解析失败时会自动回退到 workers.dev。

`wrangler.toml` 里 `name = "feedback"`、`workers_dev = true`，workers.dev 地址保留作备用：

```
https://feedback.zjkl0501.workers.dev/api/feedback
```

前提是账号的 workers.dev 子域是 `zjkl0501`。如果实际子域或 worker 名不同，改两处：

1. 客户端 `src/lib/feedback.ts` 的 `FEEDBACK_ENDPOINT` / `FEEDBACK_FALLBACK_ENDPOINT`
2. 本目录 `wrangler.toml` 的 `name`

## 安装包镜像

GitHub 的 release 资源走 `objects.githubusercontent.com`，国内下载经常只拿到一半，手机上就报
「安装包已损坏」。Worker 顺手提供一份直链：

- `GET /apk/2.0.4`：从 KV 读 `apk:2.0.4`，以
  `application/vnd.android.package-archive` 返回，文件名 `ghx-2.0.4-debug.apk`；版本号地址长缓存。
- `GET /apk/latest`：同一个包，只缓存 60 秒，换包后最多一分钟生效。

发新版后更新镜像：

```bash
cd workers/feedback
npx wrangler kv key put "apk:2.0.4" \
  --namespace-id ad768875e1654873b0e67ef5b7b276aa \
  --path ../../ghx-2.0.4-debug.apk --remote
```

然后改 `src/index.js` 里的 `APK_VERSION` / `APK_NAME` 再 `deploy`。KV 单值上限 25MB，当前包 21.4MB。

## 本地自测

```bash
cd workers/feedback
npx wrangler@latest dev
curl -s http://127.0.0.1:8787/health
curl -s -X POST http://127.0.0.1:8787/api/feedback \
  -H 'Content-Type: application/json' \
  -d '{"message":"这个功能很好用","name":"小明","email":"me@example.com","version":"2.0.4","platform":"android","source":"ghx"}'
```

带图片时把 `image` 换成一张小图的 data URL 即可。`/admin?key=...` 也能在本地打开。

## 注意

- 这是公开表单，没有验证码；靠 60 秒 IP 限流挡机器刷屏，不挡人工恶意提交。
- 图片只做体积与 MIME 校验，不重编码；`/admin` 页用 `textContent` 渲染文字，避免反馈内容里的 HTML 被执行。
- 客户端会把接口地址写死在包里，接口地址变更需要发新版。项目保持最低每周一更，尽量保持接口稳定。
