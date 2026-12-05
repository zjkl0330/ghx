import { describe, expect, it } from 'vitest'
import {
  createMilestone,
  deleteMilestone,
  dueToIso,
  isoToDay,
  milestoneError,
  updateMilestone,
} from '../milestones'

function spyClient(data: unknown = {}) {
  const calls: { path: string; init?: RequestInit }[] = []
  const client = {
    request: async <T,>(path: string, init?: RequestInit) => {
      calls.push({ path, init })
      return { data: data as T }
    },
  }
  return { client, calls }
}

const bodyOf = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

describe('dueToIso', () => {
  it('补上时间，GitHub 只认完整 ISO', () => {
    expect(dueToIso('2026-12-31')).toBe('2026-12-31T00:00:00Z')
  })

  it('两侧空白不影响', () => {
    expect(dueToIso(' 2026-01-05 ')).toBe('2026-01-05T00:00:00Z')
  })

  it('格式不对或日期不存在返回 null', () => {
    for (const bad of ['', '2026/12/31', '2026-13-01', '2026-02-30', '12-31', '20261231']) {
      expect(dueToIso(bad)).toBeNull()
    }
  })
})

describe('isoToDay', () => {
  it('截出日期部分给 date input', () => {
    expect(isoToDay('2026-12-31T00:00:00Z')).toBe('2026-12-31')
  })

  it('没有截止日期给空串', () => {
    expect(isoToDay(null)).toBe('')
    expect(isoToDay(undefined)).toBe('')
    expect(isoToDay('乱七八糟')).toBe('')
  })
})

describe('milestoneError', () => {
  it('重名单独提示', () => {
    expect(milestoneError(422, { errors: [{ code: 'already_exists' }] })).toContain('同名')
  })

  it('日期格式问题单独提示', () => {
    expect(milestoneError(422, { message: 'Validation Failed', errors: [{ message: 'due_on is invalid' }] })).toContain(
      'YYYY-MM-DD',
    )
  })

  it('403 与 404 分得清', () => {
    expect(milestoneError(403, {})).toContain('write 权限')
    expect(milestoneError(404, {})).toContain('已被别人删掉')
  })
})

describe('createMilestone', () => {
  it('POST 到 milestones，标题去空白', async () => {
    const { client, calls } = spyClient({ number: 1 })
    await createMilestone(client, 'o', 'r', { title: '  v1.7  ', due: '2026-12-31' })
    expect(calls[0].path).toBe('/repos/o/r/milestones')
    expect(calls[0].init?.method).toBe('POST')
    expect(bodyOf(calls[0].init)).toEqual({ title: 'v1.7', due_on: '2026-12-31T00:00:00Z' })
  })

  it('没写日期就不发 due_on', async () => {
    const { client, calls } = spyClient({})
    await createMilestone(client, 'o', 'r', { title: 'x', due: '' })
    expect(bodyOf(calls[0].init)).toEqual({ title: 'x' })
  })

  it('描述为空不发', async () => {
    const { client, calls } = spyClient({})
    await createMilestone(client, 'o', 'r', { title: 'x', description: '  ' })
    expect(bodyOf(calls[0].init)).toEqual({ title: 'x' })
  })
})

describe('updateMilestone', () => {
  it('关闭走 state', async () => {
    const { client, calls } = spyClient({})
    await updateMilestone(client, 'o', 'r', 3, { state: 'closed' })
    expect(calls[0].path).toBe('/repos/o/r/milestones/3')
    expect(bodyOf(calls[0].init)).toEqual({ state: 'closed' })
  })

  it('清掉截止日期要发 null，不能发空串', async () => {
    const { client, calls } = spyClient({})
    await updateMilestone(client, 'o', 'r', 3, { due: '' })
    expect(bodyOf(calls[0].init)).toEqual({ due_on: null })
  })

  it('不传的字段一个都不发', async () => {
    const { client, calls } = spyClient({})
    await updateMilestone(client, 'o', 'r', 3, { title: '新名字' })
    expect(bodyOf(calls[0].init)).toEqual({ title: '新名字' })
  })
})

describe('deleteMilestone', () => {
  it('DELETE 打到编号上', async () => {
    const { client, calls } = spyClient(null)
    await deleteMilestone(client, 'o', 'r', 3)
    expect(calls[0].path).toBe('/repos/o/r/milestones/3')
    expect(calls[0].init?.method).toBe('DELETE')
  })
})
