import { describe, expect, it } from 'vitest'
import { buildForkReminders, forkBehindText, pickForkCheckTargets } from '../fork-reminder'
import type { CompareResult, Repo } from '../types'

function repo(name: string, over: Partial<Repo> = {}): Repo {
  return {
    id: Math.floor(Math.random() * 100000),
    name,
    full_name: `me/${name}`,
    owner: 'me',
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: null,
    language: null,
    stargazers_count: 0,
    forks_count: 0,
    pushed_at: '2026-01-01T00:00:00Z',
    default_branch: 'main',
    ...over,
  }
}

function fork(name: string, over: Partial<Repo> = {}): Repo {
  return repo(name, {
    fork: true,
    owner: 'me',
    full_name: `me/${name}`,
    parent: {
      full_name: 'up/up',
      owner: 'up',
      name: 'up',
      description: null,
      default_branch: 'main',
      stargazers_count: 0,
      forks_count: 0,
      pushed_at: '',
      private: false,
      archived: false,
    },
    ...over,
  })
}

function cmp(over: Partial<CompareResult>): CompareResult {
  return {
    status: 'behind',
    ahead_by: 0,
    behind_by: 0,
    total_commits: 0,
    ...over,
  }
}

describe('forkBehindText', () => {
  it('落后时说明提交数；分叉时两边都说清；一致和领先不提醒', () => {
    expect(forkBehindText(cmp({ behind_by: 3 }))).toBe('主分支落后上游 3 个提交')
    expect(forkBehindText(cmp({ behind_by: 3, ahead_by: 2, status: 'diverged' }))).toContain('分叉')
    expect(forkBehindText(cmp({ ahead_by: 2 }))).toBe('')
    expect(forkBehindText(null)).toBe('')
  })
})

describe('pickForkCheckTargets', () => {
  it('只挑自己的 fork，并按最近推送限制数量', () => {
    const list = [
      repo('plain'),
      fork('a', { pushed_at: '2026-01-01T00:00:00Z' }),
      fork('b', { pushed_at: '2026-03-01T00:00:00Z' }),
      fork('other', { owner: 'someone', full_name: 'someone/other' }),
    ]
    const picked = pickForkCheckTargets(list, 'me', 1)
    expect(picked.targets.map((r) => r.name)).toEqual(['b'])
    expect(picked.skipped).toBe(1)
  })

  it('列表接口缺 parent 的 fork 也进入候选，由调用方补拉完整仓库', () => {
    const noParent = repo('x', { fork: true })
    const picked = pickForkCheckTargets([noParent], 'me', 10)
    expect(picked.targets.map((r) => r.name)).toEqual(['x'])
  })

  it('被无视的复刻不再参与检查，忽略大小写', () => {
    const a = fork('a')
    const picked = pickForkCheckTargets([a], 'me', 10, new Set(['ME/A']))
    expect(picked.targets).toHaveLength(0)
    expect(picked.skipped).toBe(0)
  })
})

describe('buildForkReminders', () => {
  it('只返回落后上游的自己的 fork，并带上上游信息', () => {
    const behind = fork('a')
    const upToDate = fork('b')
    const reminders = buildForkReminders(
      [behind, upToDate],
      {
        'me/a': cmp({ behind_by: 4 }),
        'me/b': cmp({ behind_by: 0, status: 'identical' }),
      },
      'me',
    )
    expect(reminders).toHaveLength(1)
    expect(reminders[0].repo.full_name).toBe('me/a')
    expect(reminders[0].upstream).toBe('up/up')
    expect(reminders[0].behind).toBe(4)
  })

  it('无视清单里的复刻不产生提醒', () => {
    const reminders = buildForkReminders(
      [fork('a')],
      { 'me/a': cmp({ behind_by: 2 }) },
      'me',
      new Set(['ME/A']),
    )
    expect(reminders).toHaveLength(0)
  })
})
