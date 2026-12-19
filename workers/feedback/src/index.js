/**
 * ghx 反馈接收 Worker。
 *
 * 接口：
 *   GET  /health                     → { ok: true }
 *   POST /api/feedback               → 提交一条反馈（文字 + 可选称呼 / 邮箱 / 图片）
 *   GET  /api/feedback               → 管理员查看最近反馈（需要 ADMIN_KEY）
 *   GET  /api/feedback/:id/image     → 管理员查看配图（需要 ADMIN_KEY）
 *   GET  /api/feedback/public        → 官网反馈墙（只含称呼 / 内容 / 图片 / 时间）
 *   GET  /api/feedback/:id/public-image → 反馈墙配图
 *   GET  /admin                      → 网页版收件箱（?key=ADMIN_KEY）
 *   GET  /apk/latest                 → 安装包国内镜像（KV 里的 release APK）
 *   OPTIONS *                        → CORS 预检
 *
 * 存储：KV binding FEEDBACK_KV，条目 180 天过期。
 * 图片单独存 `img:<id>`，列表接口只返回 hasImage，避免一次拉几百张图。
 * 不记录 IP；只留地区、UA 截断、版本与平台，够定位问题即可。
 * 设置了 TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID 时，新反馈会顺手推到 Telegram 频道。
 */

const MAX_BODY = 3 * 1024 * 1024
const MAX_MESSAGE = 2000
const MIN_MESSAGE = 4
const MAX_NAME = 40
const MAX_EMAIL = 200
const MAX_IMAGE = 1_500_000
const KEEP_SECONDS = 60 * 60 * 24 * 180
const RATE_SECONDS = 60

const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/

/**
 * 安装包镜像：GitHub 的 objects.githubusercontent.com 在国内经常下载不完整，
 * 手机装的时候报「安装包已损坏」。把 release APK 放一份到 KV，用已经绑好的
 * 自定义域名直链下载，至少国内能拿到完整文件。
 */
const APK_VERSION = '2.0.4'
const APK_KEY = `apk:${APK_VERSION}`
const APK_NAME = `ghx-${APK_VERSION}-debug.apk`

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400',
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS },
  })
}

/** 部署版本标记，只出现在 /health，方便确认边缘跑的是哪一版 */
const REV = '2026-12-19-fb8'

function clean(value, max) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function nowIso() {
  return new Date().toISOString()
}

function adminKeyOf(request) {
  const header = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (header) return header
  return new URL(request.url).searchParams.get('key') || ''
}

function isAdmin(request, env) {
  if (!env.ADMIN_KEY) return false
  return adminKeyOf(request) === env.ADMIN_KEY
}

/** 校验 data URL；返回 { mime, base64 } 或 null */
function parseImage(value) {
  const raw = String(value ?? '')
  if (!raw || raw.length > MAX_IMAGE) return null
  const m = raw.match(IMAGE_RE)
  if (!m) return null
  return { mime: `image/${m[1]}`, base64: m[2] }
}

function base64Bytes(base64) {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return bytes
}

/** Telegram 消息用纯文本，免得反馈里的尖括号被当成 HTML */
function telegramText(item, limit) {
  const who = item.name || '匿名'
  const meta = [item.version, item.platform].filter(Boolean).join(' · ')
  const head = [
    '🆕 ghx 新反馈',
    `称呼：${who}`,
    meta ? `版本：${meta}` : '',
    item.email ? `邮箱：${item.email}` : '',
    `时间：${item.createdAt}`,
  ]
    .filter(Boolean)
    .join('\n')
  const tail = item.message || ''
  const room = Math.max(0, limit - head.length - 2)
  return `${head}\n\n${room > 0 ? tail.slice(0, room) : ''}`
}

/**
 * 新反馈推到 Telegram。没配 secrets 就静默跳过；
 * 推送失败不影响已经存进 KV 的那条，客户端照样收到 ok。
 */
async function notifyTelegram(env, item, image) {
  const token = env.TELEGRAM_BOT_TOKEN
  const chat = env.TELEGRAM_CHAT_ID
  if (!token || !chat) return
  const base = `https://api.telegram.org/bot${token}`
  try {
    let res
    if (image) {
      const ext = image.mime === 'image/png' ? 'png' : image.mime === 'image/webp' ? 'webp' : 'jpg'
      const form = new FormData()
      form.append('chat_id', chat)
      form.append('caption', telegramText(item, 1024))
      form.append('photo', new Blob([base64Bytes(image.base64)], { type: image.mime }), `feedback.${ext}`)
      res = await fetch(`${base}/sendPhoto`, { method: 'POST', body: form })
    } else {
      res = await fetch(`${base}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chat,
          text: telegramText(item, 4096),
          disable_web_page_preview: true,
        }),
      })
    }
    const detail = (await res.text()).slice(0, 300)
    // 留一条最近结果，管理员自检时能确认文字/图片真的发出去了
    await env.FEEDBACK_KV.put(
      'tg:last',
      JSON.stringify({
        ok: res.ok,
        status: res.status,
        at: nowIso(),
        kind: image ? 'photo' : 'text',
        detail,
      }),
      { expirationTtl: 60 * 60 * 24 },
    )
    if (!res.ok) {
      // 不抛错：推送只是通知，别影响已经存好的反馈
      console.warn('telegram_notify_failed', res.status, detail)
    }
  } catch (err) {
    console.warn('telegram_notify_error', String(err).slice(0, 200))
  }
}

/** 管理员自检：发一条测试消息，返回 Telegram 的原始结果，便于确认 token / chat 是否正确 */
async function telegramTest(env) {
  const token = env.TELEGRAM_BOT_TOKEN
  const chat = env.TELEGRAM_CHAT_ID
  if (!token || !chat) return { ok: false, error: 'telegram_not_configured' }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chat,
        text: 'ghx 反馈机器人连通性测试：看到这条说明 TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID 都可用。',
        disable_web_page_preview: true,
      }),
    })
    const detail = (await res.text()).slice(0, 300)
    return { ok: res.ok, status: res.status, detail }
  } catch (err) {
    return { ok: false, error: String(err).slice(0, 200) }
  }
}

async function submit(request, env, ctx) {
  if (!env.FEEDBACK_KV) return json({ ok: false, error: 'kv_not_bound' }, 500)

  const length = Number(request.headers.get('content-length') || 0)
  if (length > MAX_BODY) return json({ ok: false, error: 'body_too_large' }, 413)

  let body
  try {
    body = await request.json()
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400)
  }

  const message = clean(body?.message, MAX_MESSAGE)
  if (message.length < MIN_MESSAGE) {
    return json({ ok: false, error: `message_too_short (min ${MIN_MESSAGE})` }, 400)
  }

  const email = clean(body?.email, MAX_EMAIL)
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ ok: false, error: 'invalid_email' }, 400)
  }

  const rawImage = String(body?.image ?? '')
  let image = null
  if (rawImage) {
    image = parseImage(rawImage)
    if (!image) {
      return json({ ok: false, error: 'invalid_image', detail: `image must be jpeg/png/webp data URL under ${MAX_IMAGE} chars` }, 400)
    }
  }

  // 简单按 IP 限流：同一 IP 60 秒只能提交一条
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const rateKey = `rl:${ip}`
  if (await env.FEEDBACK_KV.get(rateKey)) {
    return json({ ok: false, error: 'rate_limited' }, 429)
  }
  await env.FEEDBACK_KV.put(rateKey, '1', { expirationTtl: RATE_SECONDS })

  const id = crypto.randomUUID()
  const item = {
    id,
    message,
    name: clean(body?.name, MAX_NAME) || null,
    email: email || null,
    hasImage: !!image,
    version: clean(body?.version, 40) || null,
    platform: clean(body?.platform, 40) || null,
    source: clean(body?.source, 16) || 'ghx',
    createdAt: nowIso(),
    country: request.cf?.country || null,
    ua: clean(request.headers.get('User-Agent'), 200) || null,
  }

  // 图片先落盘，再写索引；索引写失败最多留一张 180 天后自动过期的孤儿图
  if (image) {
    await env.FEEDBACK_KV.put(`img:${id}`, rawImage, { expirationTtl: KEEP_SECONDS })
  }

  // 反向时间戳做 key：KV list 按 key 升序，这样先列出的就是最新的一条
  const key = `fb:${String(9_999_999_999_999 - Date.now()).padStart(13, '0')}:${id}`
  await env.FEEDBACK_KV.put(key, JSON.stringify(item), {
    expirationTtl: KEEP_SECONDS,
  })

  // 推送不阻塞响应：客户端拿到 ok 就够，Telegram 慢/挂了也不影响
  const notify = notifyTelegram(env, item, image)
  if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(notify)
  else await notify

  return json({ ok: true, id })
}

async function publicList(request, env) {
  const url = new URL(request.url)
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 100), 1), 500)
  const listed = await env.FEEDBACK_KV.list({ prefix: 'fb:', limit })
  const items = []
  for (const key of listed.keys) {
    const raw = await env.FEEDBACK_KV.get(key.name)
    if (!raw) continue
    try {
      const item = JSON.parse(raw)
      // 公开墙只给这三样：称呼、内容、图片；邮箱 / 版本 / UA / 地区一律不出
      items.push({
        id: item.id,
        name: item.name || null,
        message: item.message || '',
        hasImage: !!item.hasImage,
        createdAt: item.createdAt,
      })
    } catch {
      // 坏掉的一条不拖垮整页
    }
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return new Response(JSON.stringify({ ok: true, items }), {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=60',
      ...CORS,
    },
  })
}

async function publicImage(request, env, id) {
  const raw = await env.FEEDBACK_KV.get(`img:${id}`)
  if (!raw) return json({ ok: false, error: 'not_found' }, 404)
  const parsed = parseImage(raw)
  if (!parsed) return json({ ok: false, error: 'broken_image' }, 500)
  return new Response(base64Bytes(parsed.base64), {
    headers: {
      'Content-Type': parsed.mime,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

async function list(request, env) {
  if (!env.ADMIN_KEY) return json({ ok: false, error: 'not_found' }, 404)
  if (!isAdmin(request, env)) return json({ ok: false, error: 'unauthorized' }, 401)

  const url = new URL(request.url)
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 30), 1), 100)
  const listed = await env.FEEDBACK_KV.list({ prefix: 'fb:', limit })
  const items = []
  for (const key of listed.keys) {
    const raw = await env.FEEDBACK_KV.get(key.name)
    if (!raw) continue
    try {
      items.push(JSON.parse(raw))
    } catch {
      // 坏掉的一条不拖垮整页
    }
  }
  items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return json({ ok: true, items })
}

async function image(request, env, id) {
  if (!env.ADMIN_KEY) return json({ ok: false, error: 'not_found' }, 404)
  if (!isAdmin(request, env)) return json({ ok: false, error: 'unauthorized' }, 401)

  const raw = await env.FEEDBACK_KV.get(`img:${id}`)
  if (!raw) return json({ ok: false, error: 'not_found' }, 404)
  const parsed = parseImage(raw)
  if (!parsed) return json({ ok: false, error: 'broken_image' }, 500)

  const bytes = base64Bytes(parsed.base64)
  return new Response(bytes, {
    headers: {
      'Content-Type': parsed.mime,
      'Cache-Control': 'private, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

const PAGE_CSS = `
  :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --line:#e4e7ec; --text:#1c2128; --dim:#6b7280; --accent:#2f6feb; --soft:#eef4ff; }
  @media (prefers-color-scheme: dark) { :root { --bg:#15171b; --card:#1d2025; --line:#2c3038; --text:#e6e8eb; --dim:#9aa1ac; --soft:#1b2740; } }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--text); font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width: 760px; margin: 0 auto; padding: 28px 16px 64px; }
  header { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:18px; }
  h1 { font-size:19px; margin:0; }
  .meta { color:var(--dim); font-size:12px; }
  .btn { display:inline-flex; align-items:center; gap:6px; height:34px; padding:0 14px; border:1px solid var(--line); border-radius:9px; background:var(--card); color:var(--text); font-size:13px; cursor:pointer; text-decoration:none; }
  .btn:hover { border-color: var(--accent); color: var(--accent); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:16px 18px; margin-bottom:14px; }
  .row { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:8px; }
  .who { font-weight:600; }
  .chip { display:inline-block; font-size:11px; color:var(--dim); background:var(--soft); border-radius:999px; padding:1px 8px; margin-left:6px; }
  .msg { white-space:pre-wrap; word-break:break-word; margin:6px 0 0; }
  .mail { color:var(--accent); font-size:12.5px; text-decoration:none; }
  .shot { margin-top:10px; }
  .shot img { max-width:100%; border-radius:10px; border:1px solid var(--line); display:block; }
  .empty { text-align:center; color:var(--dim); padding:60px 0; }
  .login { max-width:360px; margin:80px auto; background:var(--card); border:1px solid var(--line); border-radius:14px; padding:22px; }
  .login input { width:100%; height:38px; margin:12px 0; padding:0 11px; border:1px solid var(--line); border-radius:9px; background:var(--bg); color:var(--text); }
  .login button { width:100%; height:38px; border:0; border-radius:9px; background:var(--accent); color:#fff; font-size:14px; cursor:pointer; }
  .err { color:#d1453b; font-size:12.5px; margin-top:8px; }
`

const PAGE_SCRIPT = `
  const key = new URLSearchParams(location.search).get('key') || ''
  const box = document.getElementById('list')
  const meta = document.getElementById('meta')
  const time = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })

  function el(tag, cls, text) {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  function fmt(iso) {
    const d = new Date(iso)
    return Number.isNaN(d.getTime()) ? String(iso || '') : time.format(d)
  }
  function card(item) {
    const root = el('article', 'card')
    const row = el('div', 'row')
    const who = el('div', 'who', item.name || '匿名')
    if (item.version) who.appendChild(el('span', 'chip', item.version))
    if (item.platform) who.appendChild(el('span', 'chip', item.platform))
    row.appendChild(who)
    row.appendChild(el('div', 'meta', fmt(item.createdAt)))
    root.appendChild(row)
    root.appendChild(el('p', 'msg', item.message || ''))
    if (item.email) {
      const a = el('a', 'mail', item.email)
      a.href = 'mailto:' + item.email
      root.appendChild(a)
    }
    if (item.hasImage) {
      const wrap = el('div', 'shot')
      const img = document.createElement('img')
      img.loading = 'lazy'
      img.alt = '反馈配图'
      img.src = '/api/feedback/' + encodeURIComponent(item.id) + '/image?key=' + encodeURIComponent(key)
      wrap.appendChild(img)
      root.appendChild(wrap)
    }
    return root
  }
  async function load() {
    meta.textContent = '加载中…'
    try {
      const res = await fetch('/api/feedback?limit=100&key=' + encodeURIComponent(key))
      const data = await res.json()
      if (!res.ok || !data.ok) throw new Error((data && data.error) || ('HTTP ' + res.status))
      box.textContent = ''
      meta.textContent = '共 ' + data.items.length + ' 条 · 只显示最近 100 条'
      if (!data.items.length) {
        box.appendChild(el('div', 'empty', '还没有反馈'))
        return
      }
      const frag = document.createDocumentFragment()
      data.items.forEach(function (item) { frag.appendChild(card(item)) })
      box.appendChild(frag)
    } catch (err) {
      meta.textContent = '读取失败'
      box.textContent = ''
      box.appendChild(el('div', 'empty', '读取失败：' + (err && err.message ? err.message : err)))
    }
  }
  document.getElementById('refresh').addEventListener('click', load)
  load()
`

function adminPage(env) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>ghx 反馈收件箱</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>ghx 反馈收件箱</h1>
      <div class="meta" id="meta">加载中…</div>
    </div>
    <button class="btn" id="refresh">刷新</button>
  </header>
  <main id="list"><div class="empty">加载中…</div></main>
</div>
<script>${PAGE_SCRIPT}</script>
</body>
</html>`
}

function loginPage(message) {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>ghx 反馈收件箱</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<form class="login" method="get" action="/admin">
  <h1 style="font-size:17px;margin:0 0 6px">ghx 反馈收件箱</h1>
  <p class="meta" style="margin:0">输入 ADMIN_KEY 查看反馈。</p>
  <input type="password" name="key" autofocus autocomplete="current-password" placeholder="ADMIN_KEY">
  ${message ? `<div class="err">${escapeHtml(message)}</div>` : ''}
  <button type="submit">进入</button>
</form>
</body>
</html>`
}

function admin(request, env) {
  if (!env.ADMIN_KEY) return new Response('Not Found', { status: 404 })
  if (!isAdmin(request, env)) return new Response(loginPage(''), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  })
  return new Response(adminPage(env), {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  })
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS })
    }
    if (url.pathname === '/health') {
      return json({ ok: true, rev: REV })
    }
    if ((url.pathname === '/apk/latest' || url.pathname === `/apk/${APK_VERSION}`) && request.method === 'GET') {
      const buf = await env.FEEDBACK_KV.get(APK_KEY, 'arrayBuffer')
      if (!buf) return json({ ok: false, error: 'apk_not_uploaded' }, 404)
      // 版本号地址可以长缓存；latest 只缓存一分钟，避免换包后还发上一天的旧文件
      const versioned = url.pathname !== '/apk/latest'
      return new Response(buf, {
        headers: {
          'Content-Type': 'application/vnd.android.package-archive',
          'Content-Disposition': `attachment; filename="${APK_NAME}"`,
          'Content-Length': String(buf.byteLength),
          'Cache-Control': versioned ? 'public, max-age=86400' : 'public, max-age=60',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }
    if (url.pathname === '/admin' && request.method === 'GET') {
      return admin(request, env)
    }
    if (url.pathname === '/api/feedback' && request.method === 'POST') {
      return submit(request, env, ctx)
    }
    if (url.pathname === '/api/feedback' && request.method === 'GET') {
      return list(request, env)
    }
    if (url.pathname === '/api/feedback/public' && request.method === 'GET') {
      return publicList(request, env)
    }
    const pubPic = url.pathname.match(/^\/api\/feedback\/([0-9a-f-]{36})\/public-image$/)
    if (pubPic && request.method === 'GET') {
      return publicImage(request, env, pubPic[1])
    }
    if (url.pathname === '/api/telegram-test' && request.method === 'POST') {
      if (!env.ADMIN_KEY) return json({ ok: false, error: 'not_found' }, 404)
      if (!isAdmin(request, env)) return json({ ok: false, error: 'unauthorized' }, 401)
      return json(await telegramTest(env))
    }
    if (url.pathname === '/api/telegram-last' && request.method === 'GET') {
      if (!env.ADMIN_KEY) return json({ ok: false, error: 'not_found' }, 404)
      if (!isAdmin(request, env)) return json({ ok: false, error: 'unauthorized' }, 401)
      const raw = await env.FEEDBACK_KV.get('tg:last')
      return json({ ok: true, last: raw ? JSON.parse(raw) : null })
    }
    const pic = url.pathname.match(/^\/api\/feedback\/([0-9a-f-]{36})\/image$/)
    if (pic && request.method === 'GET') {
      return image(request, env, pic[1])
    }
    return json({ ok: false, error: 'not_found' }, 404)
  },
}
