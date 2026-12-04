import { beforeEach, describe, expect, it } from 'vitest'
import { memoryKV } from '../storage'
import { commitsOf, type GhEvent } from '../stats'
import type { Repo } from '../types'
import {
  DASH_SNAPSHOT_MAX_AGE,
  forgetDashSnapshot,
  loadDashSnapshot,
  saveDashSnapshot,
  slimEvents,
  slimRepos,
  type DashSnapshotData,
} from '../dashCache'

function repo(over: Partial<Repo> = {}): Repo {
  return {
    id: 1,
    name: 'a',
    full_name: 'me/a',
    owner: 'me',
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: 'desc',
    language: 'Go',
    stargazers_count: 10,
    forks_count: 2,
    fork: false,
    pushed_at: '2026-01-01T00:00:00Z',
    default_branch: 'main',
    license: { spdx_id: 'MIT', name: 'MIT License' },
    parent: {
      full_name: 'up/a',
      owner: 'up',
      name: 'a',
      description: null,
      default_branch: 'main',
      stargazers_count: 1,
      forks_count: 0,
      pushed_at: '2025-01-01T00:00:00Z',
      private: false,
      archived: false,
    },
    ...over,
  }
}

function data(over: Partial<DashSnapshotData> = {}): DashSnapshotData {
  return {
    user: { login: 'me' },
    repos: [repo()],
    events: [{ id: '1', type: 'PushEvent', created_at: '2026-01-01T00:00:00Z' }],
    reposTruncated: false,
    eventsTruncated: false,
    ...over,
  }
}

describe('看板快照：裁剪', () => {
  it('仓库只留看板会读的字段，license / parent 这种大对象丢掉', () => {
    const [r] = slimRepos([repo()])
    expect(r.full_name).toBe('me/a')
    expect(r.stargazers_count).toBe(10)
    expect('license' in r).toBe(false)
    expect('parent' in r).toBe(false)
  })

  it('事件只留分类需要的字段', () => {
    const [e] = slimEvents([
      {
        id: '9',
        type: 'PushEvent',
        created_at: '2026-01-01T00:00:00Z',
        repo: { name: 'me/a' },
        payload: {
          size: 12,
          distinct_size: 7,
          commits: Array.from({ length: 12 }, (_, i) => ({ sha: String(i) })),
          action: null,
          // 真实响应里 payload 还有 head / ref / before 等，这里用多余字段证明会被丢掉
          ...({ head: 'abc', ref: 'refs/heads/main', before: 'def' } as object),
        },
      },
    ])
    expect(e.repo).toEqual({ name: 'me/a' })
    expect(e.payload?.distinct_size).toBe(7)
    expect(Object.keys(e.payload ?? {}).sort()).toEqual(['action', 'commits', 'distinct_size', 'size'])
  })

  it('commits 超长时整段丢掉，但提交数不能因此变少', () => {
    const raw: GhEvent = {
      type: 'PushEvent',
      payload: { size: 35, commits: Array.from({ length: 35 }, () => ({ sha: 'x' })) },
    }
    const slim = slimEvents([raw])[0]
    // 只留长度：超过 20 条就不再存空数组，靠 size 兜底
    expect(slim.payload?.commits).toBeNull()
    expect(commitsOf(slim)).toBe(commitsOf(raw))
  })

  it('20 条以内保留真实长度，不依赖 size', () => {
    const raw: GhEvent = {
      type: 'PushEvent',
      payload: { size: null, commits: Array.from({ length: 4 }, () => ({})) },
    }
    const slim = slimEvents([raw])[0]
    expect(slim.payload?.commits).toHaveLength(4)
    expect(commitsOf(slim)).toBe(4)
  })

  it('distinct_size 缺失、commits 超长时，用 size 兜住原长度', () => {
    const raw: GhEvent = {
      type: 'PushEvent',
      payload: { size: null, distinct_size: null, commits: Array.from({ length: 35 }, () => ({})) },
    }
    const slim = slimEvents([raw])[0]
    expect(commitsOf(slim)).toBe(35)
  })
})

describe('看板快照：存取', () => {
  beforeEach(() => {
    forgetDashSnapshot('acc1')
    forgetDashSnapshot('acc2')
  })

  it('存进去能读回来', async () => {
    const kv = memoryKV()
    expect(await saveDashSnapshot(kv, 'acc1', data(), 1000)).toBe(true)
    const got = await loadDashSnapshot(kv, 'acc1', 2000)
    expect(got?.data.repos).toHaveLength(1)
    expect(got?.at).toBe(1000)
  })

  it('换账号读不到', async () => {
    const kv = memoryKV()
    await saveDashSnapshot(kv, 'acc1', data(), 1000)
    expect(await loadDashSnapshot(kv, 'acc2', 2000)).toBeNull()
  })

  it('过期与时间回拨都当没有', async () => {
    const kv = memoryKV()
    await saveDashSnapshot(kv, 'acc1', data(), 1000)
    expect(await loadDashSnapshot(kv, 'acc1', 1000 + DASH_SNAPSHOT_MAX_AGE + 1)).toBeNull()
    expect(await loadDashSnapshot(kv, 'acc1', 500)).toBeNull()
  })

  it('坏 JSON 不影响启动', async () => {
    const kv = memoryKV({ 'ghx.dash.acc1': '{not json' })
    expect(await loadDashSnapshot(kv, 'acc1', 2000)).toBeNull()
  })

  it('体积超上限时不写，避免把设备存储写爆', async () => {
    const kv = memoryKV()
    const huge = data({
      repos: Array.from({ length: 300 }, (_, i) =>
        repo({ id: i, name: `r${i}`, full_name: `me/r${i}`, description: 'x'.repeat(3000) }),
      ),
    })
    expect(await saveDashSnapshot(kv, 'acc1', huge, 1000)).toBe(false)
    expect(await loadDashSnapshot(kv, 'acc1', 2000)).toBeNull()
  })

  it('没有仓库的空结果不写', async () => {
    const kv = memoryKV()
    expect(await saveDashSnapshot(kv, 'acc1', data({ repos: [] }), 1000)).toBe(false)
  })
})
