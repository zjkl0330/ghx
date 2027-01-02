import { beforeEach, describe, expect, it } from 'vitest'
import { memoryKV } from '../storage'
import {
  SAVED_SEARCH_MAX,
  SAVED_SEARCH_MAX_LEN,
  addSavedSearch,
  clearSavedSearchMemory,
  findSavedSearch,
  loadSavedSearches,
  parseSavedSearches,
  peekSavedSearches,
  removeSavedSearch,
  renameSavedSearch,
  saveSavedSearches,
  savedSearchKey,
  searchSignature,
} from '../saved-search'

beforeEach(() => {
  clearSavedSearchMemory()
})

describe('saved-search 解析与存储', () => {
  it('空值与非数组当成空表', () => {
    expect(parseSavedSearches(null)).toEqual([])
    expect(parseSavedSearches('oops')).toEqual([])
    expect(parseSavedSearches('{"a":1}')).toEqual([])
  })

  it('丢掉缺 term 的条目、补默认类别与字段', () => {
    const raw = JSON.stringify([
      { term: 'react' },
      { term: '' },
      null,
      { term: '  vite  ', kind: 'code', sort: 'stars', at: 5 },
    ])
    const list = parseSavedSearches(raw)
    expect(list.map((s) => s.term)).toEqual(['react', 'vite'])
    expect(list[0].kind).toBe('repos')
    expect(list[1].kind).toBe('code')
    expect(list[1].sort).toBe('stars')
    expect(list[1].at).toBe(5)
    expect(list[0].id).toBeTruthy()
  })

  it('去重（不区分大小写）并保留首次写法', () => {
    const raw = JSON.stringify([
      { term: 'React', kind: 'repos' },
      { term: 'react', kind: 'repos' },
      { term: 'react', kind: 'code' },
    ])
    const list = parseSavedSearches(raw)
    expect(list.map((s) => `${s.kind}:${s.term}`)).toEqual(['repos:React', 'code:react'])
  })

  it('超长关键词被截断，超出上限被丢弃', () => {
    const long = 'x'.repeat(200)
    expect(parseSavedSearches(JSON.stringify([{ term: long }]))[0].term.length).toBe(
      SAVED_SEARCH_MAX_LEN,
    )
    const many = Array.from({ length: 40 }, (_, i) => ({ term: `k${i}`, kind: 'repos' }))
    expect(parseSavedSearches(JSON.stringify(many)).length).toBe(SAVED_SEARCH_MAX)
  })

  it('键按账号分开，空账号归 anon', () => {
    expect(savedSearchKey('u1')).not.toBe(savedSearchKey('u2'))
    expect(savedSearchKey('')).toBe('ghx.savedsearch.v1.anon')
  })

  it('读写走 KV 且内存可见', async () => {
    const kv = memoryKV()
    const list = addSavedSearch([], { term: 'ghx', kind: 'repos', sort: 'stars' })
    await saveSavedSearches(kv, 'u1', list)
    expect(peekSavedSearches('u1')).toEqual(list)
    clearSavedSearchMemory()
    const back = await loadSavedSearches(kv, 'u1')
    expect(back).toEqual(list)
  })

  it('没有 KV 时也能靠内存返回', async () => {
    expect(await loadSavedSearches(null, 'u1')).toEqual([])
    await saveSavedSearches(null, 'u1', [])
    expect(peekSavedSearches('u1')).toEqual([])
  })

  it('KV 抛错不冒泡', async () => {
    const bad = {
      async get() {
        throw new Error('boom')
      },
      async set() {
        throw new Error('boom')
      },
      async remove() {},
    }
    expect(await loadSavedSearches(bad, 'u1')).toEqual([])
    await expect(saveSavedSearches(bad, 'u1', [])).resolves.toBeUndefined()
  })
})

describe('saved-search 增删改', () => {
  it('保存后置顶，重复条件复用旧 id', () => {
    const first = addSavedSearch([], { term: 'a', kind: 'repos', at: 1 })
    const second = addSavedSearch(first, { term: 'b', kind: 'repos', at: 2 })
    expect(second.map((s) => s.term)).toEqual(['b', 'a'])
    const again = addSavedSearch(second, { term: 'A', kind: 'repos', at: 3 })
    expect(again.map((s) => s.term)).toEqual(['A', 'b'])
    expect(again[0].id).toBe(first[0].id)
    expect(again.length).toBe(2)
  })

  it('空白关键词不入表，不改入参', () => {
    const list = addSavedSearch([], { term: 'a', kind: 'repos' })
    const same = addSavedSearch(list, { term: '   ', kind: 'repos' })
    expect(same).toEqual(list)
  })

  it('只有仓库类别带排序', () => {
    const list = addSavedSearch([], { term: 'a', kind: 'code', sort: 'stars' })
    expect(list[0].sort).toBeUndefined()
    expect(addSavedSearch([], { term: 'a', kind: 'repos', sort: 'stars' })[0].sort).toBe('stars')
  })

  it('上限截断', () => {
    let list = [] as ReturnType<typeof addSavedSearch>
    for (let i = 0; i < 25; i += 1) list = addSavedSearch(list, { term: `k${i}`, kind: 'repos' })
    expect(list.length).toBe(SAVED_SEARCH_MAX)
    expect(list[0].term).toBe('k24')
  })

  it('按 id 删除', () => {
    const list = addSavedSearch(addSavedSearch([], { term: 'a', kind: 'repos' }), {
      term: 'b',
      kind: 'repos',
    })
    const gone = removeSavedSearch(list, list[0].id)
    expect(gone.map((s) => s.term)).toEqual(['a'])
  })

  it('重命名置顶并清理撞车条目', () => {
    let list = addSavedSearch([], { term: 'a', kind: 'repos' })
    list = addSavedSearch(list, { term: 'b', kind: 'repos' })
    const a = list.find((s) => s.term === 'a')!
    const next = renameSavedSearch(list, a.id, '  B  ')
    expect(next.map((s) => s.term)).toEqual(['B'])
    expect(next[0].id).toBe(a.id)
  })

  it('重命名空值或找不到 id 时不变', () => {
    const list = addSavedSearch([], { term: 'a', kind: 'repos' })
    expect(renameSavedSearch(list, list[0].id, '  ')).toEqual(list)
    expect(renameSavedSearch(list, 'missing', 'b')).toEqual(list)
  })

  it('按条件查找', () => {
    const list = addSavedSearch([], { term: 'React', kind: 'repos' })
    expect(findSavedSearch(list, 'repos', 'react')?.term).toBe('React')
    expect(findSavedSearch(list, 'code', 'react')).toBeNull()
    expect(searchSignature('repos', ' React ')).toBe('repos:react')
  })
})
