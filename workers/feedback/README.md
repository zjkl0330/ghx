# feedback Worker

ghx「我的 → 反馈与建议」的后端。Cloudflare Workers + KV，单文件、无第三方依赖。

## 接口

### `POST /api/feedback`

客户端提交一条反馈。CORS 对所有来源开放，方便 Android WebView / 桌面 / 手表共用。

```json
{
  "message": "希望加一个夜间模式",
  "contact": "@someone",
  "version": "2.0.1",
  "platform": "android",
  "source": "ghx"
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `message` | 是 | 4–2000 字；超长服务端会截断 |
| `contact` | 否 | 最多 200 字，空字符串会被丢掉 |
| `version` | 否 | 客户端版本，最多 40 字 |
| `platform` | 否 | `android` / `web` / `desktop` / `watch` 等 |
| `source` | 否 | 固定 `ghx`，方便以后接别的客户端 |

成功：

```json
{ "ok": true, "id": "8f2c…" }
```

失败：`400`（JSON / 长度不合法）、`413`（请求体过大）、`429`（同一 IP 60 秒内重复提交）。

### `GET /health`

```json
{ "ok": true }
```

### `GET /api/feedback?limit=30`

管理员查看最近反馈，必须带：

```
Authorization: Bearer <ADMIN_KEY>
```

没设置 `ADMIN_KEY` 时这个接口返回 404。返回按时间倒序的数组：

```json
{ "ok": true, "items": [{ "id": "…", "message": "…", "createdAt": "…" }] }
```

## 存储

- KV binding：`FEEDBACK_KV`
- namespace：`ghx-feedback`，id `ad768875e1654873b0e67ef5b7b276aa`（在 `wrangler.toml` 里）
- 账号 id：`e7fbd632e8b0ebfdfc6fab38f9323ceb`（bai account）
- 反馈保留 180 天；限流 key 保留 60 秒
- 不存 IP；只存 `country`、截断后的 UA、版本与平台

换账号部署时，先在 Cloudflare 建一个同名 KV namespace，把 `wrangler.toml` 里的 `account_id` 与 `id` 换掉。

## 部署

需要一个有 **Workers Scripts: Edit** 与 **Workers KV Storage: Edit** 权限的 Cloudflare API Token。

```bash
cd workers/feedback
export CLOUDFLARE_API_TOKEN=...
npx wrangler@latest deploy

# 可选：设置管理员 key，之后才能 GET /api/feedback
npx wrangler@latest secret put ADMIN_KEY
```

`wrangler.toml` 里 `name = "feedback"`、`workers_dev = true`，默认地址是：

```
https://feedback.zjkl0501.workers.dev/api/feedback
```

前提是账号的 workers.dev 子域是 `zjkl0501`。如果实际子域或 worker 名不同，改两处：

1. 客户端 `src/lib/feedback.ts` 的 `FEEDBACK_ENDPOINT`
2. 本目录 `wrangler.toml` 的 `name`

## 本地自测

```bash
cd workers/feedback
npx wrangler@latest dev
curl -s http://127.0.0.1:8787/health
curl -s -X POST http://127.0.0.1:8787/api/feedback \
  -H 'Content-Type: application/json' \
  -d '{"message":"这个功能很好用","version":"2.0.1","platform":"android","source":"ghx"}'
```

## 注意

- 这是公开表单，没有验证码；靠 60 秒 IP 限流挡机器刷屏，不挡人工恶意提交。
- 客户端会把接口地址写死在包里，接口地址变更需要发新版。项目保持最低每周一更，尽量保持接口稳定。
