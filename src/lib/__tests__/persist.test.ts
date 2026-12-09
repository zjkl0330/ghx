import { describe, expect, it, vi } from 'vitest'
import {
  PERSIST_MAX,
  PERSIST_MAX_AGE,
  PERSIST_MAX_BYTES,
  PersistentCache,
  isPersistable,
  parseStorage,
  upsertStorage,
} from '../persist'

describe('isPersistable：只存公开只读', () => {
  it('仓库元信息、自述、目录、发行版、分支都存', () => {
    for (const p of [
      '/repos/a/b',
      '/repos/a/b/readme',
      '/repos/a/b/contents',
      '/repos/a/b/contents/docs/a.md?ref=dev',
      '/repos/a/b/releases',
      '/repos/a/b/branches',
      '/repos/a/b/languages',
      '/users/x',
    ]) {
      expect(isPersistable(p)).toBe(true)
    }
  })

  it('跟人走的、私有的、会变的一律不存', () => {
    for (const p of [
      '/user',
      '/user/repos',
      '/user/starred',
      '/user/starred/a/b',
      '/notifications',
      '/repos/a/b/actions/runs',
      '/repos/a/b/issues',
      '/repos/a/b/issues/1',
      '/repos/a/b/pulls',
      '/search/repositories?q=x',
    ]) {
      expect(isPersistable(p)).toBe(false)
    }
  })
})

describe('parseStorage', () => {
  const now = 1_700_000_000_000

  it('空串与坏 JSON 当空', () => {
    expect(parseStorage(null)).toEqual({})
    expect(parseStorage('not json')).toEqual({})
    expect(parseStorage('[]')).toEqual({})
  })

  it('丢掉过期的、时间在未来的、没有值的条目，其余保留', () => {
    const raw = JSON.stringify({
      '/repos/a/b': { at: now - 1000, value: { id: 1 } },
      '/repos/a/c': { at: now - PERSIST_MAX_AGE - 1, value: { id: 2 } },
      '/repos/a/d': { at: now + 60_000, value: { id: 3 } },
      '/repos/a/e': { at: now - 1000 },
    })
    const out = parseStorage(raw, now)
    expect(Object.keys(out)).toEqual(['/repos/a/b'])
    expect(out['/repos/a/b'].value).toEqual({ id: 1 })
  })

  it('ETag 原样带回来', () => {
    const raw = JSON.stringify({ '/repos/a/b': { at: now, value: 1, etag: 'W/"x"' } })
    expect(parseStorage(raw, now)['/repos/a/b'].etag).toBe('W/"x"')
  })
})

describe('upsertStorage', () => {
  const now = 1_700_000_000_000

  it('不在白名单里的路径原样返回，不写入', () => {
    const before = {}
    expect(upsertStorage(before, '/user', { at: now, value: 1 })).toBe(before)
  })

  it('超过单条体积上限就不存', () => {
    const big = { s: 'x'.repeat(PERSIST_MAX_BYTES) }
    expect(upsertStorage({}, '/repos/a/b', { at: now, value: big })).toEqual({})
  })

  it('超过条数上限淘汰最旧的', () => {
    let data: Record<string, { at: number; value: unknown }> = {}
    for (let i = 0; i < PERSIST_MAX + 5; i += 1) {
      data = upsertStorage(data, `/repos/o/r${i}`, { at: now + i, value: { i } }, PERSIST_MAX)
    }
    expect(Object.keys(data)).toHaveLength(PERSIST_MAX)
    // 最早那几条被淘汰，最新的留到最后
    expect(data['/repos/o/r0']).toBeUndefined()
    expect(data[`/repos/o/r${PERSIST_MAX + 4}`]).toBeDefined()
  })
})

describe('PersistentCache', () => {
  function fakeKv(initial: Record<string, string> = {}) {
    const store = { ...initial }
    return {
      store,
      get: vi.fn(async (k: string) => store[k] ?? null),
      set: vi.fn(async (k: string, v: string) => {
        store[k] = v
      }),
      remove: vi.fn(async (k: string) => {
        delete store[k]
      }),
    }
  }

  it('没 hydrate 之前读不到（避免把空表当成"确实没有"）', () => {
    const c = new PersistentCache(fakeKv() as never, 'me')
    expect(c.get('/repos/a/b')).toBeNull()
  })

  it('hydrate 之后能读到磁盘那份，过期的读不到', async () => {
    const now = Date.now()
    const kv = fakeKv({
      'ghx.rc.v1.me': JSON.stringify({
        '/repos/a/b': { at: now - 1000, value: { id: 1 } },
        '/repos/a/c': { at: now - PERSIST_MAX_AGE - 1, value: { id: 2 } },
      }),
    })
    const c = new PersistentCache(kv as never, 'me')
    await c.hydrate()
    expect(c.get('/repos/a/b')?.value).toEqual({ id: 1 })
    expect(c.get('/repos/a/c')).toBeNull()
  })

  it('写进去之后 flush 才落盘，且只落一次', async () => {
    vi.useFakeTimers()
    const kv = fakeKv()
    const c = new PersistentCache(kv as never, 'me')
    await c.hydrate()
    c.set('/repos/a/b', { at: Date.now(), value: { id: 1 } })
    c.set('/repos/a/c', { at: Date.now(), value: { id: 2 } })
    expect(kv.set).not.toHaveBeenCalled()
    vi.advanceTimersByTime(900)
    await vi.runOnlyPendingTimersAsync()
    expect(kv.set).toHaveBeenCalledTimes(1)
    const written = JSON.parse(kv.store['ghx.rc.v1.me'])
    expect(Object.keys(written)).toEqual(['/repos/a/b', '/repos/a/c'])
    vi.useRealTimers()
  })

  it('私有路径 set 不进去', async () => {
    const c = new PersistentCache(fakeKv() as never, 'me')
    await c.hydrate()
    c.set('/user/repos', { at: Date.now(), value: [] })
    expect(c.size).toBe(0)
  })

  it('invalidate 前缀清掉对应条目，落盘也跟着清', async () => {
    const kv = fakeKv({
      'ghx.rc.v1.me': JSON.stringify({
        '/repos/a/b': { at: Date.now(), value: 1 },
        '/repos/a/c': { at: Date.now(), value: 2 },
      }),
    })
    const c = new PersistentCache(kv as never, 'me')
    await c.hydrate()
    c.invalidate('/repos/a/b')
    expect(c.get('/repos/a/b')).toBeNull()
    expect(c.get('/repos/a/c')?.value).toBe(2)
    await c.flush()
    const written = JSON.parse(kv.store['ghx.rc.v1.me'])
    expect(Object.keys(written)).toEqual(['/repos/a/c'])
  })

  it('没有 kv 时全都不做，也不抛错', async () => {
    const c = new PersistentCache(null, 'me')
    await c.hydrate()
    c.set('/repos/a/b', { at: Date.now(), value: 1 })
    expect(c.size).toBe(0)
    await expect(c.flush()).resolves.toBeUndefined()
  })

  it('没有账号 id 时不读不写', async () => {
    const kv = fakeKv({ 'ghx.rc.v1.': JSON.stringify({ '/repos/a/b': { at: Date.now(), value: 1 } }) })
    const c = new PersistentCache(kv as never, '')
    await c.hydrate()
    expect(c.get('/repos/a/b')).toBeNull()
  })
})
