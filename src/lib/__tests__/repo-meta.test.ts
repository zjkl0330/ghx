import { describe, expect, it } from 'vitest'
import {
  canSyncFork,
  dateOnly,
  forkNeedsSync,
  forkOrigin,
  forkStatusText,
  forkUpToDate,
  licenseLabel,
  mergeUpstreamToast,
} from '../repo-meta'
import type { CompareResult, Repo } from '../types'

const cmp = (p: Partial<CompareResult>): CompareResult => ({
  status: 'identical',
  ahead_by: 0,
  behind_by: 0,
  total_commits: 0,
  ...p,
})

const repo = (p: Partial<Repo>): Repo =>
  ({
    id: 1,
    name: 'fork',
    full_name: 'me/fork',
    owner: 'me',
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: null,
    language: null,
    stargazers_count: 0,
    forks_count: 0,
    pushed_at: '2026-11-02T00:00:00Z',
    default_branch: 'main',
    ...p,
  }) as Repo

describe('forkStatusText', () => {
  it('四种状态各说一句话，别让人猜 ahead/behind 是哪边', () => {
    expect(forkStatusText(cmp({ status: 'identical' }))).toBe('与上游一致')
    expect(forkStatusText(cmp({ status: 'behind', behind_by: 3 }))).toBe('落后上游 3 个提交')
    expect(forkStatusText(cmp({ status: 'ahead', ahead_by: 2 }))).toBe('领先上游 2 个提交')
    expect(forkStatusText(cmp({ status: 'diverged', ahead_by: 2, behind_by: 5 }))).toBe(
      '已分叉：落后 5 · 领先 2',
    )
  })

  it('拿不到对比结果时说「无法比较」，不能空着', () => {
    expect(forkStatusText(null)).toBe('无法与上游比较')
  })
})

describe('forkNeedsSync', () => {
  it('落后才提醒；领先、一致、分叉但没落后都不提醒', () => {
    expect(forkNeedsSync(cmp({ status: 'behind', behind_by: 1 }))).toBe(true)
    expect(forkNeedsSync(cmp({ status: 'diverged', behind_by: 4, ahead_by: 1 }))).toBe(true)
    expect(forkNeedsSync(cmp({ status: 'diverged', behind_by: 0, ahead_by: 1 }))).toBe(false)
    expect(forkNeedsSync(cmp({ status: 'ahead', ahead_by: 1 }))).toBe(false)
    expect(forkNeedsSync(cmp({ status: 'identical' }))).toBe(false)
    expect(forkNeedsSync(null)).toBe(false)
  })
})

describe('licenseLabel', () => {
  it('正常许可证取 spdx_id', () => {
    expect(licenseLabel({ spdx_id: 'MIT', name: 'MIT License' })).toBe('MIT')
    expect(licenseLabel({ spdx_id: 'Apache-2.0', name: 'Apache License 2.0' })).toBe('Apache-2.0')
  })

  it('NOASSERTION 不是许可证，当成没有', () => {
    expect(licenseLabel({ spdx_id: 'NOASSERTION', name: 'Other' })).toBeNull()
    expect(licenseLabel({ spdx_id: null, name: 'Other' })).toBeNull()
    expect(licenseLabel({ spdx_id: '  ', name: '' })).toBeNull()
    expect(licenseLabel(null)).toBeNull()
    expect(licenseLabel(undefined)).toBeNull()
  })
})

describe('dateOnly', () => {
  it('ISO 时间只留日期', () => {
    expect(dateOnly('2011-09-04T22:48:12Z')).toBe('2011-09-04')
    expect(dateOnly('')).toBe('')
    expect(dateOnly(null)).toBe('')
    expect(dateOnly('不是日期')).toBe('')
  })
})

describe('forkOrigin', () => {
  it('普通的 fork 用 parent', () => {
    const r = repo({
      fork: true,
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
    })
    expect(forkOrigin(r)).toEqual({ fullName: 'up/up', isDirect: true })
  })

  it('只有 source 时标成间接来源（二次 fork 链）', () => {
    const r = repo({
      fork: true,
      source: {
        full_name: 'root/root',
        owner: 'root',
        name: 'root',
        description: null,
        default_branch: 'main',
        stargazers_count: 0,
        forks_count: 0,
        pushed_at: '',
        private: false,
        archived: false,
      },
    })
    expect(forkOrigin(r)).toEqual({ fullName: 'root/root', isDirect: false })
  })

  it('不是 fork 就返回 null，界面不显示这一行', () => {
    expect(forkOrigin(repo({}))).toBeNull()
  })

  it('fork 标了但 parent / source 都没有（列表接口没带）时也不显示', () => {
    expect(forkOrigin(repo({ fork: true }))).toBeNull()
  })
})

const parentRef = {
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
}

describe('canSyncFork', () => {
  it('有上游、未归档、有写权限的 fork 才能同步', () => {
    expect(canSyncFork(repo({ fork: true, parent: parentRef }), 'me')).toBe(true)
  })

  it('不是 fork 或没有 parent 就不显示', () => {
    expect(canSyncFork(repo({}), 'me')).toBe(false)
    expect(canSyncFork(repo({ fork: true }), 'me')).toBe(false)
  })

  it('已归档的 fork 是只读的，不能同步', () => {
    expect(canSyncFork(repo({ fork: true, parent: parentRef, archived: true }), 'me')).toBe(false)
  })

  it('有 permissions 时以 push 为准，别人的仓库没有写权限', () => {
    const r = repo({
      fork: true,
      parent: parentRef,
      permissions: { admin: false, push: false, pull: true },
    })
    expect(canSyncFork(r, 'me')).toBe(false)
    const w = repo({
      fork: true,
      parent: parentRef,
      permissions: { admin: true, push: true, pull: true },
    })
    expect(canSyncFork(w, 'someone')).toBe(true)
  })

  it('permissions 缺失时退回 owner 判断，未登录一律不能', () => {
    expect(canSyncFork(repo({ fork: true, parent: parentRef }), 'ME')).toBe(true)
    expect(canSyncFork(repo({ fork: true, parent: parentRef }), 'other')).toBe(false)
    expect(canSyncFork(repo({ fork: true, parent: parentRef }), null)).toBe(false)
  })
})

describe('forkUpToDate', () => {
  it('没有落后提交就算已经同步过', () => {
    expect(forkUpToDate(cmp({ status: 'identical' }))).toBe(true)
    expect(forkUpToDate(cmp({ status: 'ahead', ahead_by: 2 }))).toBe(true)
  })

  it('落后或分叉且有落后就不算同步', () => {
    expect(forkUpToDate(cmp({ status: 'behind', behind_by: 1 }))).toBe(false)
    expect(forkUpToDate(cmp({ status: 'diverged', behind_by: 2, ahead_by: 1 }))).toBe(false)
  })

  it('还没对比出结果时不提前判定为已同步', () => {
    expect(forkUpToDate(null)).toBe(false)
  })
})

describe('mergeUpstreamToast', () => {
  it('按 merge_type 给出不同提示', () => {
    expect(mergeUpstreamToast('fast-forward')).toBe('已快进同步上游')
    expect(mergeUpstreamToast('merge')).toBe('已合并上游')
    expect(mergeUpstreamToast(undefined)).toBe('已同步上游')
    expect(mergeUpstreamToast('none')).toBe('已同步上游')
  })
})
