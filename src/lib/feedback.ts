/**
 * 反馈接口。
 *
 * 客户端只做三件事：校验字段、拼请求体、POST 到 Cloudflare Worker。
 * Worker 侧的实现与接口说明在 `workers/feedback/`。
 *
 * 注意：这里不是「官方工单系统」。项目保持最低每周一更，反馈会尽量看，
 * 但不承诺逐条回复；界面上要如实写清楚。
 */

/**
 * 主接口走自定义域名。`workers.dev` 在国内经常直连不上，
 * 域名绑定与备用地址的说明见 workers/feedback/README.md。
 */
export const FEEDBACK_ENDPOINT = 'https://feedback.zjkl.qzz.io/api/feedback'

/** 备用地址：子域还没生效或解析失败时自动回退，保证老网络环境也能提交 */
export const FEEDBACK_FALLBACK_ENDPOINT = 'https://feedback.zjkl0501.workers.dev/api/feedback'

/** 反馈页的固定文案，放在 lib 里方便单测与两处界面复用 */
export const FEEDBACK_SLOGAN = '你的建议便是我最大的动力！'

export const FEEDBACK_MIN = 4
export const FEEDBACK_MAX = 2000
export const NAME_MAX = 40
export const EMAIL_MAX = 200

/** 图片按最长边 1440 压缩后一般 200~600KB；这里再兜一层，避免请求体过大 */
export const IMAGE_MAX_CHARS = 1_200_000

export interface FeedbackInput {
  message: string
  /** 称呼，选填 */
  name?: string
  /** 邮箱，选填；只有需要回信时才填 */
  email?: string
  /** 图片 data URL，选填；已经由 feedback-image 压过 */
  image?: string
  version: string
  platform: string
}

export interface FeedbackPayload {
  message: string
  name?: string
  email?: string
  image?: string
  version: string
  platform: string
  source: 'ghx'
}

/** 统一换行、去首尾空白，并按上限截断（输入框也会 maxLength，双保险） */
export function cleanFeedback(message: string): string {
  return String(message ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, FEEDBACK_MAX)
}

export function cleanName(name: string | undefined): string {
  return String(name ?? '')
    .trim()
    .slice(0, NAME_MAX)
}

export function cleanEmail(email: string | undefined): string {
  return String(email ?? '')
    .trim()
    .slice(0, EMAIL_MAX)
}

/** 引用回复、补一句「谢谢」都靠称呼，不填也能提交 */
export function feedbackProblem(message: string): string | null {
  const raw = String(message ?? '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return '写点什么再提交吧'
  if (raw.length < FEEDBACK_MIN) return `至少写 ${FEEDBACK_MIN} 个字`
  if (raw.length > FEEDBACK_MAX) return `最多 ${FEEDBACK_MAX} 个字`
  return null
}

/** 只做最基本的形状检查，不追求 RFC 级校验；留空表示不想被联系 */
export function emailProblem(email: string | undefined): string | null {
  const value = cleanEmail(email)
  if (!value) return null
  if (value.length > EMAIL_MAX) return `邮箱最多 ${EMAIL_MAX} 个字符`
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return '邮箱格式不太对，检查一下'
  return null
}

/** 图片必须是压缩后的 data URL，且不超过上限；不合法就整个丢弃 */
export function imageProblem(image: string | undefined): string | null {
  const value = String(image ?? '')
  if (!value) return null
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) return '图片格式不支持'
  if (value.length > IMAGE_MAX_CHARS) return '图片太大了，换一张小一点的'
  return null
}

export function buildFeedbackPayload(input: FeedbackInput): FeedbackPayload {
  const name = cleanName(input.name)
  const email = cleanEmail(input.email)
  const image = String(input.image ?? '')
  return {
    message: cleanFeedback(input.message),
    ...(name ? { name } : {}),
    ...(email ? { email } : {}),
    ...(image ? { image } : {}),
    version: String(input.version ?? '').slice(0, 40),
    platform: String(input.platform ?? '').slice(0, 40),
    source: 'ghx',
  }
}

export interface SubmitOptions {
  /** 指定后只请求这个地址，不再回退（单测与调试用） */
  endpoint?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export type SubmitResult = { ok: true } | { ok: false; error: string }

function failureText(status: number): string {
  if (status === 429) return '提交太频繁了，过一分钟再试'
  if (status === 413) return '内容太大了，把图片换小一点再试'
  if (status === 400) return '内容格式不对，改一下再试'
  return `提交失败（HTTP ${status}）`
}

/** 单次请求；网络错误向上抛，HTTP 错误返回状态码 */
async function postOnce(
  url: string,
  body: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<number> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    })
    return res.status
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 提交反馈。任何失败都返回结构化文案，不抛给界面。
 *
 * 先走自定义域名；如果是网络层失败（域名未绑定、DNS 被污染、超时），
 * 再自动回退到 workers.dev。HTTP 4xx 是服务端的明确答复，不回退。
 */
export async function submitFeedback(
  input: FeedbackInput,
  opts: SubmitOptions = {},
): Promise<SubmitResult> {
  const problem = feedbackProblem(input.message)
  if (problem) return { ok: false, error: problem }
  const mailProblem = emailProblem(input.email)
  if (mailProblem) return { ok: false, error: mailProblem }
  const picProblem = imageProblem(input.image)
  if (picProblem) return { ok: false, error: picProblem }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const body = JSON.stringify(buildFeedbackPayload(input))
  const timeout = opts.timeoutMs ?? 10_000
  const urls = opts.endpoint
    ? [opts.endpoint]
    : [FEEDBACK_ENDPOINT, FEEDBACK_FALLBACK_ENDPOINT]

  let lastError = '网络不可达，稍后再试'
  for (const url of urls) {
    try {
      const status = await postOnce(url, body, fetchImpl, timeout)
      if (status >= 200 && status < 300) return { ok: true }
      lastError = failureText(status)
      // 4xx 是服务端明确拒绝，换地址也一样，直接返回
      if (status >= 400 && status < 500) return { ok: false, error: lastError }
    } catch (err) {
      lastError = (err as Error).name === 'AbortError' ? '提交超时，网络可能不通' : '网络不可达，稍后再试'
    }
  }
  return { ok: false, error: lastError }
}
