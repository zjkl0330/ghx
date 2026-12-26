import { describe, expect, it } from 'vitest'
import {
  forkSyncStateFromCompare,
  locateForks,
  planForkUpdates,
  runForkUpdates,
  summarizeForkUpdates,
  type ForkUpdateResult,
} from '../fork-update'
import type { MultiAccount } from '../multi'
import type { Fork } from '../types'

const A: MultiAccount = { id: 'a', label: '@alice', login: 'alice' }
const B: MultiAccount = { id: 'b', label: '@work', login: 'work' }
const C: MultiAccount = { id: 'c', label: '无登录', login: null }

function fork(owner: string, name = 'ghx', over: Partial<Fork> = {}): Fork {
  return {
    id: 1,
    name,
    full_name: `${owner}/${name}`,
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
    created_at: '2026-01-01T00:00:00Z',
    ...over,
  }
}

describe('locateForks', () => {
  it('按账号 login 忽略大小写定位各自的 fork；没 login 为 null', () => {
    const forks = [fork('Alice'), fork('WORK')]
    const map = locateForks(forks, [A, B, C])
    expect(map.a?.owner).toBe('Alice')
    expect(map.b?.owner).toBe('WORK')
    expect(map.c).toBeNull()
  })
  it('没有复刻时为 null', () => {
    expect(locateForks([fork('someone')], [A]).a).toBeNull()
  })
})

describe('planForkUpdates', () => {
  const forks = { a: fork('alice'), b: fork('work') }

  it('一致 → 跳过；未知 → 不跳过交给执行阶段', () => {
    const tasks = planForkUpdates([A, B], forks, { a: 'identical', b: 'behind' }, 'main')
    expect(tasks.map((t) => t.skip ?? null)).toEqual(['与上游一致，已是最新', null])
  })

  it('没有 fork → 尚未复刻跳过；没有 login → 账号未校验', () => {
    const tasks = planForkUpdates([A, C], { a: null, c: null }, {}, 'main')
    expect(tasks.map((t) => t.skip ?? null)).toEqual(['尚未复刻上游', '账号未校验'])
  })

  it('分支使用自己 fork 的默认分支，缺失时回退上游默认分支', () => {
    const tasks = planForkUpdates(
      [A, B],
      { a: fork('alice', 'ghx', { default_branch: 'dev' }), b: fork('work', 'ghx', { default_branch: '' }) },
      {},
      'trunk',
    )
    expect(tasks[0].fork?.default_branch).toBe('dev')
    expect(tasks[1].branch).toBe('trunk')
  })
})

describe('runForkUpdates', () => {
  it('只对未跳过的任务发请求，串行执行并逐条回调', async () => {
    const tasks = planForkUpdates(
      [A, B, C],
      { a: fork('alice'), b: fork('work'), c: null },
      { a: 'identical', b: 'behind' },
      'main',
    )
    const called: string[] = []
    const done: ForkUpdateResult[] = []
    const results = await runForkUpdates(
      tasks,
      async (t) => {
        called.push(t.id)
        return '已合并上游'
      },
      { gap: 0, onDone: (r) => done.push(r) },
    )
    expect(called).toEqual(['b'])
    expect(done).toHaveLength(3)
    expect(results.map((r) => r.outcome)).toEqual(['skipped', 'updated', 'skipped'])
    expect(results[1].text).toBe('已合并上游')
  })

  it('单条失败不影响后面的账号，错误进入回执', async () => {
    const tasks = planForkUpdates([A, B], { a: fork('alice'), b: fork('work') }, {}, 'main')
    const results = await runForkUpdates(
      tasks,
      async (t) => {
        if (t.id === 'a') throw new Error('同步冲突')
        return '已快进同步上游'
      },
      { gap: 0 },
    )
    expect(results[0].ok).toBe(false)
    expect(results[0].outcome).toBe('failed')
    expect(results[0].text).toBe('同步冲突')
    expect(results[1].outcome).toBe('updated')
  })

  it('update 不返回值时给默认文案', async () => {
    const tasks = planForkUpdates([A], { a: fork('alice') }, { a: 'behind' }, 'main')
    const results = await runForkUpdates(tasks, async () => {}, { gap: 0 })
    expect(results[0].text).toBe('已同步上游')
  })

  it('空任务返回空回执', async () => {
    expect(await runForkUpdates([], async () => {})).toEqual([])
  })
})

describe('summarizeForkUpdates', () => {
  it('汇总更新、跳过与失败', () => {
    const text = summarizeForkUpdates([
      { id: 'a', label: 'A', ok: true, outcome: 'updated', text: '' },
      { id: 'b', label: 'B', ok: true, outcome: 'skipped', text: '' },
      { id: 'c', label: 'C', ok: false, outcome: 'failed', text: '' },
    ])
    expect(text).toBe('更新 1 个，跳过 1 个，失败 1 个')
  })
  it('全空时给兜底', () => {
    expect(summarizeForkUpdates([])).toBe('没有可更新的账号')
  })
})

describe('forkSyncStateFromCompare', () => {
  it('双 0 为一致；只落后为 behind；只领先为 ahead；既领先又落后为分叉', () => {
    expect(forkSyncStateFromCompare({ ahead_by: 0, behind_by: 0 })).toBe('identical')
    expect(forkSyncStateFromCompare({ ahead_by: 0, behind_by: 3 })).toBe('behind')
    expect(forkSyncStateFromCompare({ ahead_by: 2, behind_by: 0 })).toBe('ahead')
    expect(forkSyncStateFromCompare({ ahead_by: 2, behind_by: 3 })).toBe('diverged')
  })

  it('领先上游的 fork 在计划里直接跳过，不去覆盖它独有的提交', () => {
    const tasks = planForkUpdates([A], { a: fork('alice') }, { a: 'ahead' }, 'main')
    expect(tasks[0].skip).toBe('已包含上游全部提交，无需更新')
  })
})
