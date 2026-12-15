import { describe, expect, it, vi } from 'vitest'
import {
  buildFeedbackPayload,
  cleanContact,
  cleanFeedback,
  feedbackProblem,
  FEEDBACK_MAX,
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

  it('联系方式去掉首尾空白并截断', () => {
    expect(cleanContact('  @someone  ')).toBe('@someone')
    expect(cleanContact(undefined)).toBe('')
  })
})

describe('请求体', () => {
  it('包含版本、平台与来源，空联系方式不发送', () => {
    expect(
      buildFeedbackPayload({
        message: '  希望加一个夜间模式  ',
        contact: '   ',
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

  it('有联系方式时一起发送', () => {
    const p = buildFeedbackPayload({
      message: '有个问题',
      contact: ' me@example.com ',
      version: '2.0.1',
      platform: 'web',
    })
    expect(p.contact).toBe('me@example.com')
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
  })

  it('成功时 POST JSON 到接口', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 }))
    const r = await submitFeedback(
      { message: '这个功能很好用', contact: '@me', version: '2.0.1', platform: 'android' },
      { fetchImpl: fetchImpl as unknown as typeof fetch, endpoint: 'https://example.test/api/feedback' },
    )
    expect(r).toEqual({ ok: true })
    const [url, init] = fetchImpl.mock.calls[0]
    expect(url).toBe('https://example.test/api/feedback')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body)).toMatchObject({
      message: '这个功能很好用',
      contact: '@me',
      version: '2.0.1',
      platform: 'android',
      source: 'ghx',
    })
  })

  it('HTTP 失败翻成中文，429 单独提示', async () => {
    const fail = vi.fn().mockResolvedValue(new Response('nope', { status: 500 }))
    const r = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: fail as unknown as typeof fetch },
    )
    expect(r).toEqual({ ok: false, error: '提交失败（HTTP 500）' })

    const limited = vi.fn().mockResolvedValue(new Response('nope', { status: 429 }))
    const r2 = await submitFeedback(
      { message: '这个功能很好用', version: '2.0.1', platform: 'android' },
      { fetchImpl: limited as unknown as typeof fetch },
    )
    expect(r2).toEqual({ ok: false, error: '提交太频繁了，过一分钟再试' })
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
})
