import { beforeEach, describe, expect, it } from 'vitest'
import { memoryKV } from '../storage'
import {
  STAR_SNAPSHOT_LIMIT,
  STAR_SNAPSHOT_MAX_AGE,
  forgetStarsSnapshot,
  loadStarsSnapshot,
  saveStarsSnapshot,
} from '../starsCache'
import type { Repo } from '../types'

function repo(name: string, privateRepo = false): Repo {
  return {
    id: 1,
    name,
    full_name: `me/${name}`,
    owner: 'me',
    private: privateRepo,
    visibility: privateRepo ? 'private' : 'public',
    archived: false,
    disabled: false,
    description: 'desc',
    language: 'TypeScript',
    stargazers_count: 1,
    forks_count: 0,
    pushed_at: '2026-01-01T00:00:00Z',
    default_branch: 'main',
  }
}

describe('星标冷启动快照', () => {
  // 内存快照是模块级单例，测试之间必须清掉，否则上一条的数据会漏到下一条
  beforeEach(() => {
    forgetStarsSnapshot('acc1')
    forgetStarsSnapshot('acc2')
  })

  it('存进去能原样读出来', async () => {
    const kv = memoryKV()
    await saveStarsSnapshot(kv, 'acc1', [repo('a'), repo('b')], 1000)
    const got = await loadStarsSnapshot(kv, 'acc1', 2000)
    expect(got?.data.map((r) => r.name)).toEqual(['a', 'b'])
    expect(got?.at).toBe(1000)
  })

  it('最多只留一页多一点，不会把几百条全写进 Preferences', async () => {
    const kv = memoryKV()
    const many = Array.from({ length: 150 }, (_, i) => repo(`r${i}`))
    await saveStarsSnapshot(kv, 'acc1', many, 1000)
    const got = await loadStarsSnapshot(kv, 'acc1', 2000)
    expect(got?.data).toHaveLength(STAR_SNAPSHOT_LIMIT)
  })

  it('换账号读不到别人的星标', async () => {
    const kv = memoryKV()
    await saveStarsSnapshot(kv, 'acc1', [repo('a')], 1000)
    expect(await loadStarsSnapshot(kv, 'acc2', 2000)).toBeNull()
  })

  it('超过保留时长当没有', async () => {
    const kv = memoryKV()
    await saveStarsSnapshot(kv, 'acc1', [repo('a')], 1000)
    expect(await loadStarsSnapshot(kv, 'acc1', 1000 + STAR_SNAPSHOT_MAX_AGE + 1)).toBeNull()
  })

  it('空结果不覆盖已有的好快照', async () => {
    const kv = memoryKV()
    await saveStarsSnapshot(kv, 'acc1', [repo('a')], 1000)
    expect(await saveStarsSnapshot(kv, 'acc1', [], 2000)).toBe(false)
    const got = await loadStarsSnapshot(kv, 'acc1', 3000)
    expect(got?.data).toHaveLength(1)
  })

  it('没有 kv / 没有账号时安静地不做事', async () => {
    expect(await loadStarsSnapshot(null, 'acc1')).toBeNull()
    expect(await loadStarsSnapshot(memoryKV(), null)).toBeNull()
    expect(await saveStarsSnapshot(null, 'acc1', [repo('a')])).toBe(false)
  })
})
