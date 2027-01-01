import { describe, expect, it } from 'vitest'
import { baselineReleases, diffReleases } from '../release-alerts'

describe('关注仓库发版提醒', () => {
  it('首次启用只建基线，不刷历史提醒', () => {
    const seen = baselineReleases([{ repo: 'A/B', tag: 'v1' }])
    expect(diffReleases([{ repo: 'A/B', tag: 'v1' }], seen).fresh).toHaveLength(0)
    expect(seen['a/b']).toBe('v1')
  })

  it('tag 变化产生一次提醒，重复检查不再提醒', () => {
    const seen = baselineReleases([{ repo: 'A/B', tag: 'v1' }])
    const first = diffReleases([{ repo: 'A/B', tag: 'v2' }], seen)
    expect(first.fresh.map((x) => x.tag)).toEqual(['v2'])
    expect(diffReleases([{ repo: 'A/B', tag: 'v2' }], first.next).fresh).toHaveLength(0)
  })

  it('没有发行版的仓库不写入指纹', () => {
    const r = diffReleases([{ repo: 'A/B', tag: null }], {})
    expect(r.fresh).toHaveLength(0)
    expect(Object.keys(r.next)).toHaveLength(0)
  })
})
