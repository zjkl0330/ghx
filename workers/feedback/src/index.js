/**
 * ghx 反馈接收 Worker。
 *
 * 接口：
 *   GET  /health              → { ok: true }
 *   POST /api/feedback        → 提交一条反馈
 *   GET  /api/feedback        → 管理员查看最近反馈（需要 ADMIN_KEY）
 *   OPTIONS *                 → CORS 预检
 *
 * 存储：KV binding FEEDBACK_KV，条目 180 天过期。
 * 不记录 IP；只留地区、UA 截断、版本与平台，够定位问题即可。
 */

const MAX_BODY = 8 * 1024
const MAX_MESSAGE = 2000
const MIN_MESSAGE = 4
const MAX_CONTACT = 200
const KEEP_SECONDS = 60 * 60 * 24 * 180
const RATE_SECONDS = 60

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

function clean(value, max) {
  return String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, max)
}

function nowIso() {
  return new Date().toISOString()
}

async function submit(request, env) {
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
    contact: clean(body?.contact, MAX_CONTACT) || null,
    version: clean(body?.version, 40) || null,
    platform: clean(body?.platform, 40) || null,
    source: clean(body?.source, 16) || 'ghx',
    createdAt: nowIso(),
    country: request.cf?.country || null,
    ua: clean(request.headers.get('User-Agent'), 200) || null,
  }

  // 反向时间戳做 key：KV list 按 key 升序，这样先列出的就是最新的一条
  const key = `fb:${String(9_999_999_999_999 - Date.now()).padStart(13, '0')}:${id}`
  await env.FEEDBACK_KV.put(key, JSON.stringify(item), {
    expirationTtl: KEEP_SECONDS,
  })

  return json({ ok: true, id })
}

async function list(request, env) {
  if (!env.ADMIN_KEY) return json({ ok: false, error: 'not_found' }, 404)
  const auth = request.headers.get('Authorization') || ''
  if (auth !== `Bearer ${env.ADMIN_KEY}`) return json({ ok: false, error: 'unauthorized' }, 401)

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

export default {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS })
    }
    if (url.pathname === '/health') {
      return json({ ok: true })
    }
    if (url.pathname === '/api/feedback' && request.method === 'POST') {
      return submit(request, env)
    }
    if (url.pathname === '/api/feedback' && request.method === 'GET') {
      return list(request, env)
    }
    return json({ ok: false, error: 'not_found' }, 404)
  },
}
