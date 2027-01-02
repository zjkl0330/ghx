import { beforeEach, describe, expect, it } from 'vitest'
import { memoryKV } from '../storage'
import {
  NOTIF_SNOOZE_MAX,
  SNOOZE_PRESETS,
  addSnooze,
  clearSnoozeMemory,
  clearSnoozes,
  findSnooze,
  isSnoozed,
  loadSnoozes,
  notifSnoozeKey,
  parseSnoozes,
  peekSnoozes,
  pruneSnoozes,
  removeSnooze,
  saveSnoozes,
  snoozeLeftText,
  snoozePreset,
  snoozeUntil,
} from '../notif-snooze'

beforeEach(() => {
  clearSnoozeMemory()
})

describe('notif-snooze 解析与预设', () => {
  it('空值与非数组当成空表，坏条目丢掉', () => {
    expect(parseSnoozes(null)).toEqual([])
    expect(parseSnoozes('oops')).toEqual([])
    expect(parseSnoozes('{"a":1}')).toEqual([])
    const raw = JSON.stringify([
      { id: 't1', until: 100 },
      { id: '' , until: 100 },
      { id: 't2', until: 0 },
      null,
      { id: 't3', until: 'soon' },
      { id: 't4', until: -5 },
    ])
    expect(parseSnoozes(raw)).toEqual([{ id: 't1', until: 100 }])
  })

  it('同一 id 只留第一条，超出上限截断', () => {
    const dup = parseSnoozes(
      JSON.stringify([
        { id: 't1', until: 100 },
        { id: 't1', until: 200 },
      ]),
    )
    expect(dup).toEqual([{ id: 't1', until: 100 }])
    const many = Array.from({ length: NOTIF_SNOOZE_MAX + 10 }, (_, i) => ({ id: `t${i}`, until: 100 }))
    expect(parseSnoozes(JSON.stringify(many)).length).toBe(NOTIF_SNOOZE_MAX)
  })

  it('预设时长换算到期时刻，不认识的 key 返回 null', () => {
    const now = 1_000_000
    expect(snoozeUntil(now, '1h')).toBe(now + 3600_000)
    expect(snoozeUntil(now, '1d')).toBe(now + 24 * 3600_000)
    expect(snoozeUntil(now, 'nope')).toBeNull()
    expect(snoozePreset('1w')?.label).toBe('下周')
    expect(SNOOZE_PRESETS.length).toBeGreaterThanOrEqual(3)
  })

  it('剩余时间文案分档', () => {
    const now = 10_000_000
    expect(snoozeLeftText(now - 1, now)).toBe('已到期')
    expect(snoozeLeftText(now, now)).toBe('已到期')
    expect(snoozeLeftText(now + 30_000, now)).toBe('1 分钟后')
    expect(snoozeLeftText(now + 30 * 60_000, now)).toBe('30 分钟后')
    expect(snoozeLeftText(now + 3 * 3600_000, now)).toBe('3 小时后')
    expect(snoozeLeftText(now + 3 * 24 * 3600_000, now)).toBe('3 天后')
  })
})

describe('notif-snooze 增删与到期', () => {
  it('加暂缓置顶，重复 id 覆盖到期时刻不重复', () => {
    let list = addSnooze([], 't1', 100)
    list = addSnooze(list, 't2', 200)
    expect(list.map((s) => s.id)).toEqual(['t2', 't1'])
    list = addSnooze(list, 't1', 300)
    expect(list.map((s) => s.id)).toEqual(['t1', 't2'])
    expect(list[0].until).toBe(300)
  })

  it('空 id 或非法到期时刻不改表', () => {
    const list = addSnooze([], 't1', 100)
    expect(addSnooze(list, '  ', 200)).toEqual(list)
    expect(addSnooze(list, 't9', 0)).toEqual(list)
    expect(addSnooze(list, 't9', Number.NaN)).toEqual(list)
  })

  it('上限截断最旧的', () => {
    let list: ReturnType<typeof addSnooze> = []
    for (let i = 0; i < NOTIF_SNOOZE_MAX + 5; i += 1) list = addSnooze(list, `t${i}`, 1000 + i)
    expect(list.length).toBe(NOTIF_SNOOZE_MAX)
    expect(list[0].id).toBe(`t${NOTIF_SNOOZE_MAX + 4}`)
  })

  it('按 id 移除，prune 清掉到期项（到点即失效）', () => {
    const list = addSnooze(addSnooze([], 't1', 100), 't2', 200)
    expect(removeSnooze(list, 't1').map((s) => s.id)).toEqual(['t2'])
    expect(pruneSnoozes(list, 100).map((s) => s.id)).toEqual(['t2'])
    expect(pruneSnoozes(list, 200)).toEqual([])
  })

  it('查询只看未到期的', () => {
    const list = addSnooze([], 't1', 100)
    expect(isSnoozed(list, 't1', 99)).toBe(true)
    expect(isSnoozed(list, 't1', 100)).toBe(false)
    expect(isSnoozed(list, 't2', 0)).toBe(false)
    expect(findSnooze(list, 't1', 5)?.until).toBe(100)
    expect(findSnooze(list, 't1', 100)).toBeNull()
  })
})

describe('notif-snooze 存储', () => {
  it('键按账号分开，空账号归 anon', () => {
    expect(notifSnoozeKey('u1')).not.toBe(notifSnoozeKey('u2'))
    expect(notifSnoozeKey('')).toBe('ghx.notifsnooze.v1.anon')
  })

  it('读写走 KV 且内存可见，过期的读盘时顺手清掉', async () => {
    const kv = memoryKV()
    const list = addSnooze(addSnooze([], 'old', 100), 'live', 5000)
    await saveSnoozes(kv, 'u1', list)
    expect(peekSnoozes('u1')).toEqual(list)
    clearSnoozeMemory()
    const back = await loadSnoozes(kv, 'u1', 1000)
    expect(back.map((s) => s.id)).toEqual(['live'])
    expect(await kv.get(notifSnoozeKey('u1'))).toBe(JSON.stringify([{ id: 'live', until: 5000 }]))
  })

  it('内存命中时直接按 now 裁剪，不再读盘', async () => {
    const kv = memoryKV()
    await saveSnoozes(kv, 'u1', addSnooze([], 't1', 100))
    expect(await loadSnoozes(kv, 'u1', 50)).toHaveLength(1)
    expect(await loadSnoozes(kv, 'u1', 100)).toEqual([])
  })

  it('没有 KV 时也能靠内存返回；KV 抛错不冒泡', async () => {
    expect(await loadSnoozes(null, 'u1')).toEqual([])
    await saveSnoozes(null, 'u1', addSnooze([], 't1', 9999))
    expect(peekSnoozes('u1')).toHaveLength(1)
    const bad = {
      async get() {
        throw new Error('boom')
      },
      async set() {
        throw new Error('boom')
      },
      async remove() {
        throw new Error('boom')
      },
    }
    clearSnoozeMemory()
    expect(await loadSnoozes(bad, 'u1')).toEqual([])
    await expect(saveSnoozes(bad, 'u1', [])).resolves.toBeUndefined()
    await expect(clearSnoozes(bad, 'u1')).resolves.toBeUndefined()
  })

  it('clearSnoozes 同时清内存与盘', async () => {
    const kv = memoryKV()
    await saveSnoozes(kv, 'u1', addSnooze([], 't1', 9999))
    await clearSnoozes(kv, 'u1')
    expect(peekSnoozes('u1')).toBeNull()
    expect(await kv.get(notifSnoozeKey('u1'))).toBeNull()
  })
})
