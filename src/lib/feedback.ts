/**
 * 反馈接口。
 *
 * 客户端只做三件事：校验长度、拼请求体、POST 到 Cloudflare Worker。
 * Worker 侧的实现与接口说明在 `workers/feedback/`。
 *
 * 注意：这里不是「官方工单系统」。项目保持最低每周一更，反馈会尽量看，
 * 但不承诺逐条回复；界面上要如实写清楚。
 */

/** Worker 地址。部署时的 worker 名与 workers.dev 子域见 workers/feedback/README.md。 */
export const FEEDBACK_ENDPOINT = 'https://feedback.zjkl0501.workers.dev/api/feedback'

/** 反馈页的固定文案，放在 lib 里方便单测与两处界面复用 */
export const FEEDBACK_SLOGAN = '你的建议便是我最大的动力！'

export const FEEDBACK_MIN = 4
export const FEEDBACK_MAX = 2000
export const CONTACT_MAX = 200

export interface FeedbackInput {
  message: string
  contact?: string
  version: string
  platform: string
}

export interface FeedbackPayload {
  message: string
  contact?: string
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

export function cleanContact(contact: string | undefined): string {
  return String(contact ?? '')
    .trim()
    .slice(0, CONTACT_MAX)
}

/** 返回中文错误文案；null 表示可以提交 */
export function feedbackProblem(message: string): string | null {
  const raw = String(message ?? '').replace(/\r\n?/g, '\n').trim()
  if (!raw) return '写点什么再提交吧'
  if (raw.length < FEEDBACK_MIN) return `至少写 ${FEEDBACK_MIN} 个字`
  if (raw.length > FEEDBACK_MAX) return `最多 ${FEEDBACK_MAX} 个字`
  return null
}

export function buildFeedbackPayload(input: FeedbackInput): FeedbackPayload {
  const contact = cleanContact(input.contact)
  return {
    message: cleanFeedback(input.message),
    ...(contact ? { contact } : {}),
    version: String(input.version ?? '').slice(0, 40),
    platform: String(input.platform ?? '').slice(0, 40),
    source: 'ghx',
  }
}

export interface SubmitOptions {
  endpoint?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export type SubmitResult = { ok: true } | { ok: false; error: string }

/**
 * 提交反馈。任何失败都返回结构化文案，不抛给界面。
 * 12 秒超时与项目里其它网络请求保持一致。
 */
export async function submitFeedback(
  input: FeedbackInput,
  opts: SubmitOptions = {},
): Promise<SubmitResult> {
  const problem = feedbackProblem(input.message)
  if (problem) return { ok: false, error: problem }

  const fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 12_000)
  try {
    const res = await fetchImpl(opts.endpoint ?? FEEDBACK_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildFeedbackPayload(input)),
      signal: controller.signal,
    })
    if (!res.ok) {
      return {
        ok: false,
        error: res.status === 429 ? '提交太频繁了，过一分钟再试' : `提交失败（HTTP ${res.status}）`,
      }
    }
    return { ok: true }
  } catch (err) {
    const name = (err as Error).name
    return {
      ok: false,
      error: name === 'AbortError' ? '提交超时，网络可能不通' : '网络不可达，稍后再试',
    }
  } finally {
    clearTimeout(timer)
  }
}
