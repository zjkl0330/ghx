import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import {
  createLabel,
  deleteLabel,
  labelError,
  normalizeColor,
  updateLabel,
} from '../issues'

function spyClient(data: unknown = {}) {
  const calls: { path: string; init?: RequestInit }[] = []
  const client = {
    request: async (path: string, init?: RequestInit) => {
      calls.push({ path, init })
      return { data, rate: null, scopes: [], link: null }
    },
  } as unknown as ApiClient
  return { client, calls }
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

describe('normalizeColor', () => {
  it('去掉 # 并转小写', () => {
    expect(normalizeColor('#D73A4A')).toBe('d73a4a')
    expect(normalizeColor('d73a4a')).toBe('d73a4a')
  })

  it('3 位简写展开成 6 位', () => {
    expect(normalizeColor('#abc')).toBe('aabbcc')
  })

  it('两侧空白不影响', () => {
    expect(normalizeColor('  #0e8a16  ')).toBe('0e8a16')
  })

  it('非法值返回 null，不硬塞一个默认色', () => {
    for (const bad of ['', '  ', '#12', '#12345', '#1234567', 'gggggg', '#zzz', 'red']) {
      expect(normalizeColor(bad)).toBeNull()
    }
  })
})

describe('labelError', () => {
  it('422 重名给专门的提示', () => {
    expect(labelError(422, { message: 'Validation Failed', errors: [{ code: 'already_exists' }] })).toBe(
      '已有同名标签，换个名字',
    )
  })

  it('422 颜色问题单独说，不要和重名混在一起', () => {
    expect(labelError(422, { message: 'Validation Failed', errors: [{ code: 'invalid', message: 'color is invalid' }] })).toContain(
      '6 位十六进制',
    )
  })

  it('403 说明是权限，不是网络', () => {
    expect(labelError(403, {})).toContain('write 权限')
  })

  it('404 说明可能被别人删了', () => {
    expect(labelError(404, {})).toContain('已被别人删掉')
  })

  it('其他状态兜底带上码与原文', () => {
    expect(labelError(500, { message: 'boom' })).toBe('boom')
    expect(labelError(418, {})).toContain('418')
  })
})

describe('createLabel', () => {
  it('POST 到 labels，名称去空白', async () => {
    const { client, calls } = spyClient({ name: 'bug' })
    await createLabel(client, 'o', 'r', { name: '  bug  ', color: 'd73a4a' })
    expect(calls[0].path).toBe('/repos/o/r/labels')
    expect(calls[0].init?.method).toBe('POST')
    expect(bodyOf(calls[0].init)).toEqual({ name: 'bug', color: 'd73a4a' })
  })

  it('描述为空就不发这个字段', async () => {
    const { client, calls } = spyClient({})
    await createLabel(client, 'o', 'r', { name: 'x', color: 'ffffff', description: '   ' })
    expect(bodyOf(calls[0].init)).toEqual({ name: 'x', color: 'ffffff' })
  })
})

describe('updateLabel', () => {
  it('改名走 new_name', async () => {
    const { client, calls } = spyClient({})
    await updateLabel(client, 'o', 'r', 'bug', { name: 'defect' })
    expect(calls[0].init?.method).toBe('PATCH')
    expect(bodyOf(calls[0].init)).toEqual({ new_name: 'defect' })
  })

  it('空描述要能清掉 —— 传空串，不能当没传', async () => {
    const { client, calls } = spyClient({})
    await updateLabel(client, 'o', 'r', 'bug', { description: '' })
    expect(bodyOf(calls[0].init)).toEqual({ description: '' })
  })

  it('undefined 表示不动，字段不该出现', async () => {
    const { client, calls } = spyClient({})
    await updateLabel(client, 'o', 'r', 'bug', { color: '0e8a16' })
    expect(bodyOf(calls[0].init)).toEqual({ color: '0e8a16' })
  })

  it('名字里的空格与斜杠要编码', async () => {
    const { client, calls } = spyClient({})
    await deleteLabel(client, 'o', 'r', 'good first issue')
    expect(calls[0].path).toBe('/repos/o/r/labels/good%20first%20issue')
    expect(calls[0].init?.method).toBe('DELETE')
  })
})
