import { beforeEach, describe, expect, it } from 'vitest'
import type { TokenRecord } from '../types'
import { memoryKV } from '../storage'
import {
  TOKEN_ORDER_KEY,
  isUsableToken,
  moveToken,
  normalizeOrder,
  orderRecords,
  parseOrder,
  pickDefaultToken,
  raiseToken,
  readTokenOrder,
  skippedNotice,
  writeTokenOrder,
} from '../token-order'

function rec(patch: Partial<TokenRecord> & { id: string }): TokenRecord {
  return {
    name: patch.id,
    kind: 'classic',
    preview: 'ghp_••••••••abcd',
    createdAt: '2026-01-01T00:00:00Z',
    expiresAt: null,
    scopes: ['repo'],
    login: null,
    lastCheckedAt: null,
    lastStatus: 'ok',
    baseUrl: 'https://api.github.com',
    ...patch,
  }
}

describe('顺序对齐', () => {
  it('保留用户排好的顺序', () => {
    expect(normalizeOrder(['c', 'a', 'b'], ['a', 'b', 'c'])).toEqual(['c', 'a', 'b'])
  })

  it('丢掉已被删除的 id', () => {
    expect(normalizeOrder(['a', 'ghost', 'b'], ['a', 'b'])).toEqual(['a', 'b'])
  })

  it('新导入的追加到末尾，不挤占常用账号', () => {
    expect(normalizeOrder(['b', 'a'], ['a', 'b', 'c'])).toEqual(['b', 'a', 'c'])
  })

  it('重复 id 只留第一次出现的位置', () => {
    expect(normalizeOrder(['b', 'a', 'b'], ['a', 'b'])).toEqual(['b', 'a'])
  })

  it('空顺序按记录原序补齐', () => {
    expect(normalizeOrder([], ['a', 'b'])).toEqual(['a', 'b'])
  })
})

describe('调整优先级', () => {
  it('上移一位', () => {
    expect(moveToken(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b'])
  })

  it('下移一位', () => {
    expect(moveToken(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c'])
  })

  it('已在顶端再上移不动', () => {
    expect(moveToken(['a', 'b'], 'a', -1)).toEqual(['a', 'b'])
  })

  it('已在末端再下移不动', () => {
    expect(moveToken(['a', 'b'], 'b', 1)).toEqual(['a', 'b'])
  })

  it('id 不在顺序里时原样返回', () => {
    expect(moveToken(['a', 'b'], 'gone', -1)).toEqual(['a', 'b'])
  })

  it('提到第一位', () => {
    expect(raiseToken(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b'])
  })

  it('已经是第一位时不变', () => {
    expect(raiseToken(['a', 'b'], 'a')).toEqual(['a', 'b'])
  })
})

describe('按优先级取记录', () => {
  it('顺序决定输出顺序', () => {
    const list = [rec({ id: 'a' }), rec({ id: 'b' }), rec({ id: 'c' })]
    expect(orderRecords(list, ['c', 'a', 'b']).map((r) => r.id)).toEqual(['c', 'a', 'b'])
  })

  it('顺序里缺的 id 补到末尾，一条都不丢', () => {
    const list = [rec({ id: 'a' }), rec({ id: 'b' }), rec({ id: 'c' })]
    expect(orderRecords(list, ['b']).map((r) => r.id)).toEqual(['b', 'a', 'c'])
  })
})

describe('可用性判断', () => {
  const now = Date.parse('2026-06-01T00:00:00Z')

  it('正常令牌可用', () => {
    expect(isUsableToken(rec({ id: 'a', lastStatus: 'ok' }), now)).toBe(true)
  })

  it('校验判失效的不可用', () => {
    expect(isUsableToken(rec({ id: 'a', lastStatus: 'invalid' }), now)).toBe(false)
  })

  it('已过期的不可用', () => {
    expect(isUsableToken(rec({ id: 'a', lastStatus: 'expired' }), now)).toBe(false)
  })

  it('过期时间已过，即使状态还写着 ok 也不算', () => {
    expect(
      isUsableToken(rec({ id: 'a', lastStatus: 'ok', expiresAt: '2026-05-01T00:00:00Z' }), now),
    ).toBe(false)
  })

  it('未校验过仍算可用 —— 没校验不代表不能用', () => {
    expect(isUsableToken(rec({ id: 'a', lastStatus: 'unknown' }), now)).toBe(true)
  })

  it('七天内到期仍算可用', () => {
    expect(
      isUsableToken(rec({ id: 'a', lastStatus: 'ok', expiresAt: '2026-06-05T00:00:00Z' }), now),
    ).toBe(true)
  })
})

describe('挑默认令牌', () => {
  const now = Date.parse('2026-06-01T00:00:00Z')

  it('取优先级最高的那条', () => {
    const list = [rec({ id: 'a' }), rec({ id: 'b' })]
    const pick = pickDefaultToken(list, ['b', 'a'], now)
    expect(pick?.record.id).toBe('b')
    expect(pick?.skipped).toEqual([])
  })

  it('第一条失效就跳到下一条，并记下被跳过的', () => {
    const list = [
      rec({ id: 'a', name: '主', lastStatus: 'invalid' }),
      rec({ id: 'b', name: '备' }),
    ]
    const pick = pickDefaultToken(list, ['a', 'b'], now)
    expect(pick?.record.id).toBe('b')
    expect(pick?.skipped.map((r) => r.name)).toEqual(['主'])
    expect(skippedNotice(pick)).toBe('主 已失效，改用 备')
  })

  it('跳过的不止一条时全部列出', () => {
    const list = [
      rec({ id: 'a', name: '甲', lastStatus: 'invalid' }),
      rec({ id: 'b', name: '乙', lastStatus: 'expired' }),
      rec({ id: 'c', name: '丙' }),
    ]
    const pick = pickDefaultToken(list, ['a', 'b', 'c'], now)
    expect(pick?.record.id).toBe('c')
    expect(skippedNotice(pick)).toBe('甲、乙 已失效，改用 丙')
  })

  it('全部不可用时仍返回第一条，并标记 allUnusable', () => {
    const list = [
      rec({ id: 'a', lastStatus: 'invalid' }),
      rec({ id: 'b', lastStatus: 'invalid' }),
    ]
    const pick = pickDefaultToken(list, ['a', 'b'], now)
    expect(pick?.record.id).toBe('a')
    expect(pick?.allUnusable).toBe(true)
    // 全坏时不弹「某某已失效」，否则每次启动都弹一遍
    expect(skippedNotice(pick)).toBe('')
  })

  it('没有令牌时返回 null', () => {
    expect(pickDefaultToken([], [], now)).toBeNull()
  })

  it('顺序与记录不一致时也按记录集合兜住', () => {
    const list = [rec({ id: 'b' })]
    const pick = pickDefaultToken(list, ['gone', 'b'], now)
    expect(pick?.record.id).toBe('b')
  })
})

describe('顺序的存取', () => {
  let kv: ReturnType<typeof memoryKV>

  beforeEach(() => {
    kv = memoryKV()
  })

  it('写进去能原样读回来', async () => {
    await writeTokenOrder(kv, ['c', 'a', 'b'])
    expect(await readTokenOrder(kv)).toEqual(['c', 'a', 'b'])
  })

  it('没存过时给空数组', async () => {
    expect(await readTokenOrder(kv)).toEqual([])
  })

  it('坏 JSON 当没存过，不让启动流程崩', () => {
    expect(parseOrder('{oops')).toEqual([])
    expect(parseOrder('null')).toEqual([])
    expect(parseOrder('{"a":1}')).toEqual([])
  })

  it('数组里混进非字符串时只留字符串', () => {
    expect(parseOrder('["a",1,null,"b"]')).toEqual(['a', 'b'])
  })

  it('KV 为 null 时不抛错', async () => {
    await expect(writeTokenOrder(null, ['a'])).resolves.toBeUndefined()
    expect(await readTokenOrder(null)).toEqual([])
  })

  it('写入用的是公开的键名', async () => {
    await writeTokenOrder(kv, ['a'])
    expect(await kv.get(TOKEN_ORDER_KEY)).toBe('["a"]')
  })
})
