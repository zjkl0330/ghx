import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import {
  REACTION_KINDS,
  addReaction,
  applyReaction,
  groupReactions,
  listReactions,
  reactionTargetKey,
  reactionsPath,
  rememberReactionId,
  removeReaction,
  shouldFetchReactions,
  type Reaction,
} from '../reactions'

const rx = (id: number, content: Reaction['content'], login: string): Reaction => ({
  id,
  content,
  user: { login },
})

/** 只记调用，不关心返回；需要返回体的用例自己覆盖 request */
function spyClient(data: unknown = []) {
  const calls: { path: string; init?: RequestInit; opts?: unknown }[] = []
  const client = {
    request: async (path: string, init?: RequestInit, opts?: unknown) => {
      calls.push({ path, init, opts })
      return { data, rate: null, scopes: [], link: null }
    },
    graphql: async () => ({ data: null, errors: [], rate: null }),
    graphqlUrl: 'https://api.github.com/graphql',
    authToken: 't',
  } as unknown as ApiClient
  return { client, calls }
}

describe('reactionsPath', () => {
  it('Issue 与 PR 共用 issues 路径', () => {
    expect(reactionsPath({ kind: 'issue', owner: 'a', repo: 'b', number: 7 })).toBe(
      '/repos/a/b/issues/7/reactions',
    )
  })

  it('评论走 issues/comments', () => {
    expect(reactionsPath({ kind: 'issue-comment', owner: 'a', repo: 'b', commentId: 99 })).toBe(
      '/repos/a/b/issues/comments/99/reactions',
    )
  })

  it('Review 走 pulls/{n}/reviews', () => {
    expect(
      reactionsPath({ kind: 'review', owner: 'a', repo: 'b', pull: 12, reviewId: 34 }),
    ).toBe('/repos/a/b/pulls/12/reviews/34/reactions')
  })

  it('名字里的特殊字符要编码，否则拼出别的路径', () => {
    expect(reactionsPath({ kind: 'issue', owner: 'a b', repo: 'c/d', number: 1 })).toBe(
      '/repos/a%20b/c%2Fd/issues/1/reactions',
    )
  })
})

describe('listReactions', () => {
  it('必须带 per_page=100 —— 默认 30 条会让计数偏小', async () => {
    const { client, calls } = spyClient([])
    await listReactions(client, { kind: 'issue', owner: 'a', repo: 'b', number: 1 })
    expect(calls[0].path).toBe('/repos/a/b/issues/1/reactions?per_page=100')
  })

  it('强制回源，不吃缓存', async () => {
    const { client, calls } = spyClient([])
    await listReactions(client, { kind: 'issue', owner: 'a', repo: 'b', number: 1 })
    expect(calls[0].opts).toEqual({ fresh: true })
  })

  it('返回体不是数组时当空处理，别让页面炸', async () => {
    const { client } = spyClient({ message: 'Not Found' })
    expect(await listReactions(client, { kind: 'issue', owner: 'a', repo: 'b', number: 1 })).toEqual([])
  })
})

describe('addReaction / removeReaction', () => {
  it('POST body 只有 content', async () => {
    const { client, calls } = spyClient({ id: 5, content: '+1', user: { login: 'me' } })
    const r = await addReaction(client, { kind: 'issue', owner: 'a', repo: 'b', number: 1 }, 'heart')
    expect(calls[0].init?.method).toBe('POST')
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ content: 'heart' })
    expect(r?.id).toBe(5)
  })

  it('DELETE 用 reaction id，不是 content', async () => {
    const { client, calls } = spyClient(null)
    await removeReaction(client, { kind: 'issue-comment', owner: 'a', repo: 'b', commentId: 9 }, 123)
    expect(calls[0].path).toBe('/repos/a/b/issues/comments/9/reactions/123')
    expect(calls[0].init?.method).toBe('DELETE')
  })
})

describe('groupReactions', () => {
  it('按种类计数，保持固定顺序', () => {
    const groups = groupReactions(
      [rx(1, 'heart', 'a'), rx(2, 'heart', 'b'), rx(3, '+1', 'c')],
      'zzz',
    )
    expect(groups.map((g) => [g.content, g.count])).toEqual([
      ['+1', 1],
      ['heart', 2],
    ])
  })

  it('认出自己那条，login 大小写不敏感', () => {
    const groups = groupReactions([rx(7, 'rocket', 'ZJKL')], 'zjkl')
    expect(groups[0].mine).toBe(7)
  })

  it('不是自己的不标 mine', () => {
    const groups = groupReactions([rx(7, 'rocket', 'other')], 'zjkl')
    expect(groups[0].mine).toBeUndefined()
  })

  it('不知道自己是谁时不标 mine', () => {
    expect(groupReactions([rx(7, 'rocket', 'zjkl')], null)[0].mine).toBeUndefined()
    expect(groupReactions([rx(7, 'rocket', 'zjkl')], undefined)[0].mine).toBeUndefined()
  })

  it('未知种类丢掉，不塞问号', () => {
    const groups = groupReactions([
      { id: 1, content: 'party_parrot' as never, user: { login: 'a' } },
      rx(2, 'eyes', 'a'),
    ])
    expect(groups.map((g) => g.content)).toEqual(['eyes'])
  })

  it('每条都带 emoji 与中文名，UI 不用再查表', () => {
    const g = groupReactions([rx(1, 'confused', 'a')])[0]
    expect(g.emoji).toBe('😕')
    expect(g.label).toBe('疑惑')
  })

  it('空列表与脏数据都返回空数组', () => {
    expect(groupReactions([])).toEqual([])
    expect(groupReactions([null as never, { id: 'x' } as never])).toEqual([])
  })
})

describe('applyReaction', () => {
  it('加到空列表，位置按固定顺序', () => {
    const out = applyReaction([], 'heart', 'add', 11)
    expect(out).toEqual([{ ...REACTION_KINDS[5], count: 1, mine: 11 }])
  })

  it('已有的组只加计数，不重复插', () => {
    const base = applyReaction([], 'heart', 'add', 11)
    const out = applyReaction(base, 'heart', 'add')
    expect(out).toHaveLength(1)
    expect(out[0].count).toBe(2)
  })

  it('先加 heart 再加 +1，+1 要排在前面', () => {
    let g = applyReaction([], 'heart', 'add')
    g = applyReaction(g, '+1', 'add')
    expect(g.map((x) => x.content)).toEqual(['+1', 'heart'])
  })

  it('删到 0 就整组移除，不留「0」胶囊', () => {
    const one = applyReaction([], 'eyes', 'add', 3)
    expect(applyReaction(one, 'eyes', 'remove')).toEqual([])
  })

  it('删到还有剩，计数减一、mine 清空', () => {
    let g = applyReaction([], 'laugh', 'add', 3)
    g = applyReaction(g, 'laugh', 'add')
    const out = applyReaction(g, 'laugh', 'remove')
    expect(out[0].count).toBe(1)
    expect(out[0].mine).toBeUndefined()
  })

  it('删一个本来就没有的种类，原样返回', () => {
    const base = applyReaction([], 'heart', 'add')
    expect(applyReaction(base, 'rocket', 'remove')).toBe(base)
  })

  it('不改入参', () => {
    const base = applyReaction([], 'heart', 'add', 1)
    const copy = JSON.parse(JSON.stringify(base))
    applyReaction(base, 'heart', 'add')
    expect(base).toEqual(copy)
  })
})

describe('rememberReactionId', () => {
  it('把 POST 回来的 id 填到自己那一组', () => {
    const g = applyReaction([], 'hooray', 'add')
    expect(g[0].mine).toBeUndefined()
    const out = rememberReactionId(g, 'hooray', 42)
    expect(out[0].mine).toBe(42)
    expect(out[0].count).toBe(1)
  })

  it('别的内容不动', () => {
    const g = applyReaction(applyReaction([], 'hooray', 'add'), 'eyes', 'add', 9)
    const out = rememberReactionId(g, 'hooray', 42)
    expect(out.find((x) => x.content === 'eyes')?.mine).toBe(9)
  })
})

describe('reactionTargetKey / shouldFetchReactions', () => {
  const A = { kind: 'issue', owner: 'o', repo: 'r', number: 5 } as const
  const B = { kind: 'issue', owner: 'o', repo: 'r', number: 5 } as const
  const other = { kind: 'issue', owner: 'o', repo: 'r', number: 6 } as const
  const otherRepo = { kind: 'issue', owner: 'o', repo: 'r2', number: 5 } as const

  it('同类同编号才是同一个宿主（不在名字里用 # 之外的分隔符混淆 repo#5 与 repo#6）', () => {
    expect(reactionTargetKey(A)).toBe(reactionTargetKey(B))
    expect(reactionTargetKey(A)).not.toBe(reactionTargetKey(other))
    expect(reactionTargetKey(A)).not.toBe(reactionTargetKey(otherRepo))
  })

  it('评论与 Review 的身份不撞', () => {
    const c = reactionTargetKey({ kind: 'issue-comment', owner: 'o', repo: 'r', commentId: 5 })
    const rv = reactionTargetKey({ kind: 'review', owner: 'o', repo: 'r', pull: 5, reviewId: 5 })
    expect(c).not.toBe(rv)
    expect(c).not.toBe(reactionTargetKey(A))
  })

  it('从没拉过 → 要拉', () => {
    expect(shouldFetchReactions(null, A, 'me')).toBe(true)
  })

  it('同宿主同账号 → 不再拉（展开再收起不该反复打网络）', () => {
    const loaded = { target: reactionTargetKey(A), me: 'me' }
    expect(shouldFetchReactions(loaded, B, 'me')).toBe(false)
  })

  it('换号 → 必须重拉：不然「我的」高亮按上一个账号的登录名算', () => {
    const loaded = { target: reactionTargetKey(A), me: 'alice' }
    expect(shouldFetchReactions(loaded, A, 'bob')).toBe(true)
  })

  it('换宿主 → 必须重拉', () => {
    const loaded = { target: reactionTargetKey(A), me: 'alice' }
    expect(shouldFetchReactions(loaded, other, 'alice')).toBe(true)
  })

  it('登录态从无到有 → 重拉（只读那份拿不到 mine，点不出取消）', () => {
    const loaded = { target: reactionTargetKey(A), me: null }
    expect(shouldFetchReactions(loaded, A, 'alice')).toBe(true)
    expect(shouldFetchReactions(loaded, A, null)).toBe(false)
  })
})
