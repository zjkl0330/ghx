import { describe, expect, it } from 'vitest'
import {
  OUTBOX_MAX,
  OUTBOX_MAX_ATTEMPTS,
  addOutbox,
  adoptOutbox,
  backoffMs,
  canSwitchOutbox,
  classifyOutboxError,
  clearOutbox,
  clearOutboxItems,
  clearOutboxMemory,
  describeOutbox,
  discardOutboxItem,
  dueAt,
  failOutboxItem,
  failedOutbox,
  holdOutbox,
  loadOutbox,
  markSending,
  nextDue,
  onceOf,
  outboxKey,
  parseOutbox,
  peekOutbox,
  pendingOutbox,
  resumeOutbox,
  retryOutboxItem,
  saveOutbox,
  type OutboxItem,
} from '../outbox'
import { memoryKV } from '../storage'

function seed(over: Partial<OutboxItem> = {}): OutboxItem {
  return {
    id: 'a',
    kind: 'comment',
    repository: 'o/r',
    number: 12,
    body: 'hi',
    createdAt: 1000,
    notBefore: 1000,
    uncertain: false,
    error: null,
    idempotent: false,
    account: 'me',
    signIn: false,
    attempts: 0,
    ...over,
  }
}

describe('outboxKey / parseOutbox', () => {
  it('按账号分 key，空账号落到 anon', () => {
    expect(outboxKey('tok')).toBe('ghx.outbox.v1.tok')
    expect(outboxKey('')).toBe('ghx.outbox.v1.anon')
  })

  it('空值与坏 JSON 退回空数组', () => {
    expect(parseOutbox(null)).toEqual([])
    expect(parseOutbox('oops')).toEqual([])
    expect(parseOutbox('{}')).toEqual([])
  })

  it('丢掉未知类型、缺 id 的项，同 id 只留第一条', () => {
    const raw = JSON.stringify([
      { id: 'a', kind: 'comment', body: 'x' },
      { id: 'a', kind: 'comment', body: 'dup' },
      { id: 'b', kind: 'merge' },
      { kind: 'comment' },
      null,
      'x',
    ])
    const out = parseOutbox(raw)
    expect(out.map((i) => i.id)).toEqual(['a'])
    expect(out[0].body).toBe('x')
  })

  it('缺省字段按安全默认补齐（idempotent 默认 true，account 默认 null）', () => {
    const out = parseOutbox(JSON.stringify([{ id: 'a', kind: 'read' }]))
    expect(out[0].idempotent).toBe(true)
    expect(out[0].account).toBeNull()
    expect(out[0].uncertain).toBe(false)
    expect(out[0].attempts).toBe(0)
    expect(out[0].error).toBeNull()
  })

  it('上限截断', () => {
    const raw = Array.from({ length: OUTBOX_MAX + 10 }, (_, i) => ({ id: `i${i}`, kind: 'read' }))
    expect(parseOutbox(JSON.stringify(raw)).length).toBe(OUTBOX_MAX)
  })
})

describe('onceOf / addOutbox', () => {
  it('评论与非幂等请求只可能一次，其余可重发', () => {
    expect(onceOf({ kind: 'comment', idempotent: false })).toBe(true)
    expect(onceOf({ kind: 'request', idempotent: false })).toBe(true)
    expect(onceOf({ kind: 'request', idempotent: true })).toBe(false)
    expect(onceOf({ kind: 'read', idempotent: false })).toBe(false)
  })

  it('新项补齐时间、账号与自增 id', () => {
    const { list, item, deduped } = addOutbox([], { kind: 'comment', body: 'hi' }, 5000, 'me')
    expect(deduped).toBe(false)
    expect(item.createdAt).toBe(5000)
    expect(item.notBefore).toBe(5000)
    expect(item.account).toBe('me')
    expect(list.length).toBe(1)
  })

  it('delayMs 写进 notBefore', () => {
    const { item } = addOutbox([], { kind: 'read', delayMs: 3000 }, 1000)
    expect(item.notBefore).toBe(4000)
  })

  it('同一个非幂等 request 连点两次不排两条', () => {
    const draft = { kind: 'request' as const, idempotent: false, tag: 'merge:o/r#1', method: 'PUT', path: '/x', body: '{}' }
    const first = addOutbox([], draft, 1000, 'me')
    const second = addOutbox(first.list, draft, 2000, 'me')
    expect(second.deduped).toBe(true)
    expect(second.list.length).toBe(1)
    expect(second.item.id).toBe(first.item.id)
  })

  it('已失败的同类 request 不算重复（用户可以再点）', () => {
    const draft = { kind: 'request' as const, idempotent: false, tag: 't', method: 'PUT', path: '/x' }
    const first = addOutbox([], draft, 1000, 'me')
    const failed = first.list.map((i) => ({ ...i, error: 'boom' }))
    expect(addOutbox(failed, draft, 2000, 'me').deduped).toBe(false)
  })

  it('不同账号的同名操作互不归并', () => {
    const draft = { kind: 'request' as const, idempotent: false, tag: 't', method: 'PUT', path: '/x' }
    const first = addOutbox([], draft, 1000, 'a')
    expect(addOutbox(first.list, draft, 2000, 'b').deduped).toBe(false)
  })

  it('幂等请求不去重', () => {
    const draft = { kind: 'request' as const, idempotent: true, tag: 't', method: 'PUT', path: '/x' }
    const first = addOutbox([], draft, 1000, 'me')
    expect(addOutbox(first.list, draft, 2000, 'me').deduped).toBe(false)
  })

  it('超出上限时丢最旧的', () => {
    let list: OutboxItem[] = []
    for (let i = 0; i < OUTBOX_MAX + 2; i++) list = addOutbox(list, { kind: 'read' }, i).list
    expect(list.length).toBe(OUTBOX_MAX)
    expect(list[0].createdAt).toBe(2)
  })
})

describe('backoffMs / dueAt / nextDue', () => {
  it('退避 5s 起步翻倍，封顶 10 分钟', () => {
    expect(backoffMs(0)).toBe(5000)
    expect(backoffMs(1)).toBe(10000)
    expect(backoffMs(10)).toBe(600_000)
    expect(backoffMs(-1)).toBe(5000)
  })

  it('到点前不发，到点后发', () => {
    const it = seed({ notBefore: 2000 })
    expect(dueAt(it, 1999)).toBe(2000)
    expect(dueAt(it, 2000)).toBe(2000)
  })

  it('手机时钟被往回拨时不跟着傻等', () => {
    // createdAt 比 now 还晚，planned 直接取 now
    const it = seed({ createdAt: 100_000, notBefore: 200_000 })
    expect(dueAt(it, 1000)).toBe(1000)
  })

  it('账号挂起只在未过期且不超过上限时生效', () => {
    const it = seed({ notBefore: 1000 })
    expect(dueAt(it, 1000, 5000)).toBe(5000)
    expect(dueAt(it, 1000, 1000 + 3 * 3600_000)).toBe(1000)
  })

  it('nextDue 跳过失败项与未到点的，取最早到点的', () => {
    const list = [
      seed({ id: 'a', notBefore: 5000 }),
      seed({ id: 'b', notBefore: 100 }),
      seed({ id: 'c', notBefore: 50, error: 'x' }),
      seed({ id: 'd', notBefore: 200, createdAt: 10 }),
    ]
    expect(nextDue(list, 1000)?.id).toBe('b')
    expect(nextDue(list, 10)).toBeNull()
  })

  it('按账号挂起时不发那个账号的', () => {
    const list = [seed({ id: 'a', account: 'x', notBefore: 0 }), seed({ id: 'b', account: 'y', notBefore: 0 })]
    expect(nextDue(list, 1000, { x: 9999 })?.id).toBe('b')
  })
})

describe('markSending / classifyOutboxError / failOutboxItem', () => {
  it('评论发之前先标不确定，幂等操作不标', () => {
    const list = [seed({ id: 'a', kind: 'comment' }), seed({ id: 'b', kind: 'read' })]
    const marked = markSending(list, 'a')
    expect(marked[0].uncertain).toBe(true)
    expect(marked[1].uncertain).toBe(false)
  })

  it('按状态码分类', () => {
    expect(classifyOutboxError({ status: 401, message: 'x' }).kind).toBe('signin')
    expect(classifyOutboxError({ status: 500, message: 'x' }).kind).toBe('retry')
    expect(classifyOutboxError({ status: 429, message: 'x' }).kind).toBe('retry')
    expect(classifyOutboxError({ status: 422, message: 'x' }).kind).toBe('refuse')
    expect(classifyOutboxError({ status: 0, message: 'Failed to fetch' }).kind).toBe('unclear')
  })

  it('限流带上重置时刻做挂起', () => {
    const f = classifyOutboxError({ status: 403, message: 'x', resetAt: 9000 })
    expect(f.pauseUntil).toBe(9000)
  })

  it('retry：attempts+1 并推迟', () => {
    const out = failOutboxItem([seed()], 'a', { kind: 'retry', message: 'HTTP 500' }, 1000)
    expect(out[0].attempts).toBe(1)
    expect(out[0].notBefore).toBe(6000)
    expect(out[0].error).toBeNull()
  })

  it('retry 到次数上限后变成永久失败，等用户重试', () => {
    const out = failOutboxItem(
      [seed({ attempts: OUTBOX_MAX_ATTEMPTS - 1 })],
      'a',
      { kind: 'retry', message: 'HTTP 502' },
      1000,
    )
    expect(out[0].error).toBe('HTTP 502')
  })

  it('signin 打标记，error 也写上', () => {
    const out = failOutboxItem([seed()], 'a', { kind: 'signin', message: '401' }, 1000)
    expect(out[0].signIn).toBe(true)
    expect(out[0].error).toBe('401')
  })

  it('refuse 写 error，不再自动发', () => {
    const out = failOutboxItem([seed()], 'a', { kind: 'refuse', message: '422' }, 1000)
    expect(out[0].error).toBe('422')
    expect(nextDue(out, 9999)).toBeNull()
  })

  it('unclear 的非幂等评论：保持 uncertain 停住等用户；nextDue 不自动重发', () => {
    const out = failOutboxItem([seed({ kind: 'comment', idempotent: false, uncertain: true })], 'a', { kind: 'unclear', message: '断网' }, 1000)
    expect(out[0].uncertain).toBe(true)
    expect(out[0].error).toBeNull()
    expect(out[0].notBefore).toBe(6000)
    expect(nextDue(out, 1000)).toBeNull()
    // 到点之后也不自动发：发两次评论比漏一条更糟
    expect(nextDue(out, 999999)).toBeNull()
    // 用户点重试后才重新可发
    expect(nextDue(retryOutboxItem(out, 'a', 1000), 1000)?.id).toBe('a')
  })

  it('unclear 的幂等操作：自动退避重试', () => {
    const out = failOutboxItem([seed({ kind: 'request', idempotent: true })], 'a', { kind: 'unclear', message: '断网' }, 1000)
    expect(out[0].attempts).toBe(1)
    expect(out[0].notBefore).toBe(6000)
  })
})

describe('重试 / 丢弃 / 挂起 / 换号', () => {
  it('用户重试清掉错误并从现在起可发；评论保留 uncertain 以便查重', () => {
    const out = retryOutboxItem([seed({ error: 'x', signIn: true, attempts: 3, uncertain: true })], 'a', 2000)
    expect(out[0].error).toBeNull()
    expect(out[0].signIn).toBe(false)
    expect(out[0].attempts).toBe(0)
    expect(out[0].notBefore).toBe(2000)
    expect(out[0].uncertain).toBe(false)
  })

  it('非评论重试后也不再不确定（用户已确认）', () => {
    const out = retryOutboxItem([seed({ kind: 'request', uncertain: true })], 'a', 2000)
    expect(out[0].uncertain).toBe(false)
  })

  it('丢弃只去掉那一条', () => {
    const list = [seed({ id: 'a' }), seed({ id: 'b' })]
    expect(discardOutboxItem(list, 'a').map((i) => i.id)).toEqual(['b'])
  })

  it('hold 只动指定的、没失败的那几条', () => {
    const list = [seed({ id: 'a' }), seed({ id: 'b', error: 'x' }), seed({ id: 'c' })]
    const out = holdOutbox(list, new Set(['a', 'b']), 1000, 5000)
    expect(out[0].notBefore).toBe(6000)
    expect(out[1].notBefore).toBe(1000)
    expect(out[2].notBefore).toBe(1000)
  })

  it('还有登录态未知的项时不能换号', () => {
    expect(canSwitchOutbox([seed({ account: 'a' })])).toBe(true)
    expect(canSwitchOutbox([seed({ account: null })])).toBe(false)
  })

  it('adopt 给未知账号认领当前登录', () => {
    const out = adoptOutbox([seed({ account: null }), seed({ id: 'b', account: 'x' })], 'me')
    expect(out[0].account).toBe('me')
    expect(out[1].account).toBe('x')
  })

  it('重新登录后解开该账号的 signIn 项', () => {
    const list = [seed({ id: 'a', signIn: true, error: '401', account: 'me' }), seed({ id: 'b', signIn: true, error: '401', account: 'other' })]
    const out = resumeOutbox(list, 'me', 9000)
    expect(out[0].error).toBeNull()
    expect(out[0].signIn).toBe(false)
    expect(out[0].notBefore).toBe(9000)
    expect(out[1].error).toBe('401')
  })

  it('clearOutboxItems：不传账号清全部，传了就只清那个', () => {
    const list = [seed({ id: 'a', account: 'me' }), seed({ id: 'b', account: 'other' })]
    expect(clearOutboxItems(list).length).toBe(0)
    expect(clearOutboxItems(list, 'me').map((i) => i.id)).toEqual(['b'])
  })
})

describe('describeOutbox / pending / failed', () => {
  it('每种类型的说明都是人话', () => {
    expect(describeOutbox(seed({ kind: 'read' }))).toBe('标记通知已读')
    expect(describeOutbox(seed({ kind: 'done' }))).toBe('标记通知完成')
    expect(describeOutbox(seed({ kind: 'comment' }))).toBe('评论 o/r#12')
    expect(describeOutbox(seed({ kind: 'close' }))).toBe('关闭 issue #12')
    expect(describeOutbox(seed({ kind: 'close', isPullRequest: true }))).toBe('关闭 PR #12')
    expect(describeOutbox(seed({ kind: 'reopen', isPullRequest: true }))).toBe('重新打开 PR #12')
    expect(describeOutbox(seed({ kind: 'request', method: 'PUT', path: '/x' }))).toBe('PUT /x')
  })

  it('pending / failed 按 error 是否为空分开', () => {
    const list = [seed({ id: 'a' }), seed({ id: 'b', error: 'x' })]
    expect(pendingOutbox(list).map((i) => i.id)).toEqual(['a'])
    expect(failedOutbox(list).map((i) => i.id)).toEqual(['b'])
  })
})

describe('读写设备存储', () => {
  it('存一份再读回来一致', async () => {
    clearOutboxMemory()
    const kv = memoryKV()
    const list = [seed()]
    await saveOutbox(kv, 'me', list)
    expect(peekOutbox('me')).toEqual(list)
    clearOutboxMemory()
    await expect(loadOutbox(kv, 'me')).resolves.toEqual(list)
  })

  it('没有 kv 或读盘抛错时退回空表', async () => {
    clearOutboxMemory()
    await expect(loadOutbox(null, 'x')).resolves.toEqual([])
    const bad = {
      get: async () => {
        throw new Error('boom')
      },
      set: async () => {},
      remove: async () => {},
    }
    await expect(loadOutbox(bad, 'x')).resolves.toEqual([])
  })

  it('clearOutbox 同时清内存与落盘', async () => {
    clearOutboxMemory()
    const kv = memoryKV()
    await saveOutbox(kv, 'me', [seed()])
    await clearOutbox(kv, 'me')
    expect(peekOutbox('me')).toBeNull()
    clearOutboxMemory()
    await expect(loadOutbox(kv, 'me')).resolves.toEqual([])
  })
})
