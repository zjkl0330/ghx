import { describe, expect, it, vi } from 'vitest'
import {
  buildFeedbackPayload,
  cleanEmail,
  cleanFeedback,
  cleanName,
  emailProblem,
  feedbackProblem,
  FEEDBACK_FALLBACK_ENDPOINT,
  FEEDBACK_MAX,
  imageProblem,
  IMAGE_MAX_CHARS,
  submitFeedback,
} from '../feedback'

describe('反馈文本', () => {
  it('统一换行、去首尾空白', () => {
    expect(cleanFeedback('  a\r\nb\r  ')).toBe('a\nb')
  })

  it('超过上限会截断', () => {
    expect(cleanFeedback('x'.repeat(FEEDBACK_MAX + 10))).toHaveLength(FEEDBACK_MAX)
  })

  it('太短 / 太长 / 空都给出中文提示', () => {
    expect(feedbackProblem('')).toContain('写点什么')
    expect(feedbackProblem('abc')).toContain('至少')
    expect(feedbackProblem('x'.repeat(FEEDBACK_MAX + 1))).toContain('最多')
    expect(feedbackProblem('这个功能很好用')).toBeNull()
  })

  it('称呼与邮箱去掉首尾空白', () => {
    expect(cleanName('  小明  ')).toBe('小明')
    expect(cleanName(undefined)).toBe('')
    expect(cleanEmail('  me@example.com ')).toBe('me@example.com')
  })
})

describe('邮箱校验', () => {
  it('留空不算错，格式不对给提示', () => {
    expect(emailProblem('')).toBeNull()
    expect(emailProblem(undefined)).toBeNull()
    expect(emailProblem('me@example.com')).toBeNull()
    expect(emailProblem('not-an-email')).toContain('格式')
    expect(emailProblem('a@b')).toContain('格式')
  })
})

describe('图片校验', () => {
  const ok = 'data:image/jpeg;base64,AAAA'

  it('留空不算错，合法 data URL 通过', () => {
    expect(imageProblem(undefined)).toBeNull()
    expect(imageProblem(ok)).toBeNull()
  })

  it('非图片 data URL 或超长都拒绝', () => {
    expect(imageProblem('data:text/plain;base64,AAAA')).toContain('格式')
    expect(imageProblem('data:image/gif;base64,AAAA')).toContain('格式')
    expect(imageProblem(`data:image/png;base64,${'A'.repeat(IMAGE_MAX_CHARS)}`)).toContain('太大')
  })
})

describe('请求体', () => {
  it('称呼 / 邮箱 / 图片为空时不发送', () => {
    expect(
      buildFeedbackPayload({
        message: '  希望加一个夜间模式  ',
        name: '   ',
        email: '',
        version: '2.0.1',
        platform: 'android',
      }),
    ).toEqual({
      message: '希望加一个夜间模式',
      version: '2.0.1',
      platform: 'android',
      source: 'ghx',
    })
  })

  it('有称呼 / 邮箱 / 图片时一起发送', () => {
    const p = buildFeedbackPayload({
      message: '有个问题',
      name: ' 小明 ',
      email: ' me@example.com ',
      image: 'data:image/png;base64,AAAA',
      version: '2.0.1',
      platform: 'web',
    })
    expect(p.name).toBe('小明')
    expect(p.email).toBe('me@example.com')
    expect(p.image).toBe('data:image/png;base64,AAAA')
  })
})

describe('提交', () => {
  it('校验不通过时不发请求', async () => {
    const fetchImpl = vi.fn()
    const r = await submitFeedback(
      { message: 'x', version: '2.0.1', platform: 'android' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    )
    expect(r.ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()

    const r2 = await submitFeedback(
      { message: '这个功能很好用', email: 'bad', version: '2.0.1', platform: 'android' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    )
    expect(r2.ok).toBe(false)
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('成功时 POST JSON 到接口', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
    const r = await submitFeedback(
      {
        message: '这个功能很好用',
        name: '小明',
        email: 'me@example.com',
        image: 'data:image/jpeg;base64,AAAA',
        version: '2.0.1',
        platform: 'android',
      },
      { fetchImpl: fetchImpl as unknown as typeof fetch, endpoint: 'https://example.test/api/feedback' },
    )
    expect(r).toEqual({ ok: true })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://example.test/api/feedback')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toMatchObject({
      message: '这个功能很好用',
      name: '小明',
      email: 'me@example.com',
      image: 'data:image/jpeg;base64,AAAA',
      version: '2.0.1',
      platform: 'android',
      source: 'ghx',
    })
  })

  it('HTTP 失败翻成中文，429 / 413 单独提示', async () => {
    const fail = vi.fn().mockResolvedValue(new Response('nope', { status: 500 }))
    const r = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: fail as unknown as typeof fetch, endpoint: 'https://example.test/api/feedback' },
    )
    expect(r).toEqual({ ok: false, error: '提交失败（HTTP 500）' })

    const limited = vi.fn().mockResolvedValue(new Response('nope', { status: 429 }))
    const r2 = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: limited as unknown as typeof fetch, endpoint: 'https://example.test/api/feedback' },
    )
    expect(r2).toEqual({ ok: false, error: '提交太频繁了，过一分钟再试' })
    expect(limited).toHaveBeenCalledTimes(1)

    const big = vi.fn().mockResolvedValue(new Response('nope', { status: 413 }))
    const r3 = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: big as unknown as typeof fetch, endpoint: 'https://example.test/api/feedback' },
    )
    expect(r3.ok).toBe(false)
    if (!r3.ok) expect(r3.error).toContain('图片')
  })

  it('网络失败不抛异常', async () => {
    const fail = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const r = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: fail as unknown as typeof fetch },
    )
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain('网络不可达')
  })

  it('主域名网络失败时回退到 workers.dev', async () => {
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('{"ok":true}', { status: 200 }))
    const r = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    )
    expect(r).toEqual({ ok: true })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect(fetchImpl.mock.calls[0][0]).toContain('feedback.zjkl.qzz.io')
    expect(fetchImpl.mock.calls[1][0]).toBe(FEEDBACK_FALLBACK_ENDPOINT)
  })

  it('4xx 是服务端明确拒绝，不再回退', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('bad', { status: 400 }))
    const r = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: fetchImpl as unknown as typeof fetch },
    )
    expect(r.ok).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })
})
