import { describe, expect, it } from 'vitest'
import {
  collectAllPages,
  dedupeRepos,
  planStarSync,
  shouldFetchNext,
  starSyncPending,
  starSyncSummary,
} from '../star-sync'
import type { Repo } from '../types'

function repo(full_name: string, id = 1): Repo {
  const [owner, name] = full_name.split('/')
  return {
    id,
    name,
    full_name,
    owner,
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: null,
    language: null,
    stargazers_count: 0,
    forks_count: 0,
    pushed_at: '',
    default_branch: 'main',
  }
}

describe('dedupeRepos', () => {
  it('按 full_name 忽略大小写去重并保留首次出现', () => {
    const list = dedupeRepos([repo('A/one'), repo('a/ONE'), repo('b/two')])
    expect(list.map((r) => r.full_name)).toEqual(['A/one', 'b/two'])
  })

  it('空 full_name 直接丢掉', () => {
    expect(dedupeRepos([repo(''), repo('a/b')]).map((r) => r.full_name)).toEqual(['a/b'])
  })
})

describe('planStarSync 差量', () => {
  const src = [repo('a/one'), repo('a/two')]
  const dst = [repo('a/two'), repo('a/three')]

  it('源有目标没有的列为新增；目标额外的默认保留', () => {
    const plan = planStarSync(src, dst)
    expect(plan.add.map((r) => r.full_name)).toEqual(['a/one'])
    expect(plan.keep.map((r) => r.full_name)).toEqual(['a/three'])
    expect(plan.remove).toEqual([])
    expect(plan.same.map((r) => r.full_name)).toEqual(['a/two'])
  })

  it('显式开启 removeExtra 才把目标额外项列为移除', () => {
    const plan = planStarSync(src, dst, true)
    expect(plan.keep).toEqual([])
    expect(plan.remove.map((r) => r.full_name)).toEqual(['a/three'])
    expect(plan.add.map((r) => r.full_name)).toEqual(['a/one'])
  })

  it('大小写不同的同一个仓库不算差量', () => {
    const plan = planStarSync([repo('Owner/Repo')], [repo('owner/repo')])
    expect(plan.add).toEqual([])
    expect(plan.remove).toEqual([])
    expect(plan.keep).toEqual([])
    expect(plan.same).toHaveLength(1)
  })

  it('两边都空：没有新增也没有移除', () => {
    const plan = planStarSync([], [])
    expect(starSyncPending(plan)).toBe(false)
    expect(plan.keep).toEqual([])
  })

  it('目标已有全部源仓库时 pending 为 false', () => {
    expect(starSyncPending(planStarSync([repo('a/one')], [repo('a/one')]))).toBe(false)
    expect(starSyncPending(planStarSync([repo('a/one')], []))).toBe(true)
    expect(starSyncPending(planStarSync([], [repo('a/one')], true))).toBe(true)
  })
})

describe('全量分页收集', () => {
  it('Link 有 next 继续，空页立即停', async () => {
    const seen: number[] = []
    const all = await collectAllPages(
      async (page) => {
        seen.push(page)
        return { rows: page === 1 ? [repo('a/1')] : [], linkNext: true }
      },
      (r) => r.full_name,
      { perPage: 1, maxPages: 5 },
    )
    expect(seen).toEqual([1, 2])
    expect(all.items.map((r) => r.full_name)).toEqual(['a/1'])
    expect(all.truncated).toBe(false)
  })

  it('没有 Link 时满页才继续，不足一页就停', async () => {
    const seen: number[] = []
    const all = await collectAllPages(
      async (page) => {
        seen.push(page)
        return { rows: page === 1 ? [repo('a/1'), repo('a/2')] : [repo('a/3')] }
      },
      (r) => r.full_name,
      { perPage: 2, maxPages: 5 },
    )
    expect(seen).toEqual([1, 2])
    expect(all.items.map((r) => r.full_name)).toEqual(['a/1', 'a/2', 'a/3'])
  })

  it('跨页重复按 key 去掉，保留先出现的', async () => {
    const all = await collectAllPages(
      async (page) => ({
        rows: page === 1 ? [repo('a/1'), repo('a/2')] : [repo('a/2'), repo('a/3')],
        linkNext: page === 1,
      }),
      (r) => r.full_name,
      { perPage: 3, maxPages: 5 },
    )
    expect(all.items.map((r) => r.full_name)).toEqual(['a/1', 'a/2', 'a/3'])
    expect(all.pages).toBe(2)
  })

  it('达到 maxPages 仍有下一页时标记 truncated', async () => {
    const all = await collectAllPages(
      async () => ({ rows: [repo('a/1')], linkNext: true }),
      (r) => r.full_name,
      { perPage: 1, maxPages: 3 },
    )
    expect(all.pages).toBe(3)
    expect(all.truncated).toBe(true)
    expect(all.items).toHaveLength(1)
  })

  it('任意一页失败直接抛错，不返回半截', async () => {
    await expect(
      collectAllPages(
        async (page) => {
          if (page === 2) throw new Error('网络断了')
          return { rows: [repo('a/1')], linkNext: true }
        },
        (r) => r.full_name,
        { perPage: 1, maxPages: 5 },
      ),
    ).rejects.toThrow('网络断了')
  })

  it('shouldFetchNext 尊重上限与 Link', () => {
    expect(shouldFetchNext(true, 0, 10, 1, 5)).toBe(true)
    expect(shouldFetchNext(false, 9, 10, 1, 5)).toBe(false)
    expect(shouldFetchNext(false, 10, 10, 1, 5)).toBe(true)
    expect(shouldFetchNext(true, 10, 10, 5, 5)).toBe(false)
  })
})

describe('starSyncSummary', () => {
  it('只有保留项时说明默认保留', () => {
    const plan = planStarSync([], [repo('a/three')])
    expect(starSyncSummary(plan)).toContain('保留 1 个额外 Star')
  })
  it('一致时说明无需同步', () => {
    expect(starSyncSummary(planStarSync([repo('a/1')], [repo('a/1')]))).toContain('已经一致')
  })
  it('两边为空', () => {
    expect(starSyncSummary(planStarSync([], []))).toContain('都没有 Star')
  })
  it('报告新增、失败与保留', () => {
    const plan = planStarSync([repo('a/1'), repo('a/2')], [repo('a/3')])
    const text = starSyncSummary(plan, 1)
    expect(text).toContain('新增 1 个 Star')
    expect(text).toContain('1 个新增失败')
    expect(text).toContain('保留 1 个')
  })
})
