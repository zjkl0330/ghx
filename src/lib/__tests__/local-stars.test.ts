import { describe, expect, it } from 'vitest'
import {
  MAX,
  exportStarsJson,
  mergeStars,
  parseStarsFile,
  toggleLocalStar,
  localStarNames,
  type LocalStar,
} from '../local-stars'
import type { Repo } from '../types'

/**
 * 跨设备搬运（N11）只走文件，所以这份 JSON 就是唯一的契约。
 *
 * 两条底线：
 *  · 导出的一定能原样导入回来（否则「备份了但恢复不了」）；
 *  · 导入的一定补齐 Repo 的必填字段（文件可能是手写的、旧版本的、
 *    别人转了手的），不能让缺字段的对象进到界面里当仓库用。
 */

function repo(fullName: string, extra: Partial<Repo> = {}): Repo {
  const [owner, name] = fullName.split('/')
  return {
    id: 1,
    name,
    full_name: fullName,
    owner,
    private: false,
    visibility: 'public',
    archived: false,
    disabled: false,
    description: '说明',
    language: 'TypeScript',
    stargazers_count: 10,
    forks_count: 2,
    pushed_at: '2026-12-01T00:00:00Z',
    default_branch: 'main',
    ...extra,
  }
}

const NOW = Date.parse('2026-12-28T00:00:00Z')

describe('导出', () => {
  it('带版本与导出时间，stars 原样保留', () => {
    const list: LocalStar[] = [{ repo: repo('a/b'), at: 1 }]
    const json = exportStarsJson(list, new Date(NOW))
    const parsed = JSON.parse(json)
    expect(parsed.version).toBe(1)
    expect(parsed.exportedAt).toBe(new Date(NOW).toISOString())
    expect(parsed.stars).toHaveLength(1)
    expect(parsed.stars[0].repo.full_name).toBe('a/b')
  })

  it('导出的一定能导入回来', () => {
    const list: LocalStar[] = [
      { repo: repo('a/b'), at: 1 },
      { repo: repo('c/d', { private: true, visibility: 'private' }), at: 2 },
    ]
    const back = parseStarsFile(exportStarsJson(list, new Date(NOW)), NOW)
    expect(back.ok).toBe(true)
    if (!back.ok) return
    expect(back.items.map((x) => x.repo.full_name)).toEqual(['a/b', 'c/d'])
    expect(back.items[1].repo.private).toBe(true)
  })
})

describe('导入', () => {
  it('坏 JSON、没有 stars、空数组都给出人话原因', () => {
    expect(parseStarsFile('{')).toMatchObject({ ok: false })
    expect(parseStarsFile('{"foo":1}')).toMatchObject({ ok: false })
    expect(parseStarsFile('{"stars":[]}')).toMatchObject({ ok: false })
    const r = parseStarsFile('{')
    expect(!r.ok && r.error).toContain('JSON')
  })

  it('兼容裸数组（有人会把列表直接贴成 JSON）', () => {
    const r = parseStarsFile(JSON.stringify([{ repo: { full_name: 'a/b' } }]), NOW)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.items[0].repo.name).toBe('b')
    expect(r.items[0].repo.default_branch).toBe('main')
  })

  it('缺必填字段也补成合法 Repo，缺 owner/name 的直接丢', () => {
    const r = parseStarsFile(
      JSON.stringify({
        stars: [
          { repo: { full_name: 'a/b' } },
          { repo: { full_name: 'no-slash' } },
          { repo: { full_name: '/x' } },
          { nothing: true },
        ],
      }),
      NOW,
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.items).toHaveLength(1)
    const one = r.items[0].repo
    expect(one.owner).toBe('a')
    expect(one.name).toBe('b')
    expect(one.visibility).toBe('public')
    expect(one.stargazers_count).toBe(0)
    expect(Number.isNaN(Date.parse(one.pushed_at))).toBe(false)
  })

  it('收藏时间缺失时用导入时间兜底', () => {
    const r = parseStarsFile(JSON.stringify([{ repo: { full_name: 'a/b' } }]), NOW)
    expect(r.ok && r.items[0].at).toBe(NOW)
  })
})

describe('合并', () => {
  it('重复的跳过（大小写不敏感），新条目排在前面', () => {
    const cur: LocalStar[] = [{ repo: repo('A/B'), at: 1 }]
    const incoming: LocalStar[] = [
      { repo: repo('a/b'), at: 2 },
      { repo: repo('c/d'), at: 3 },
    ]
    const r = mergeStars(cur, incoming)
    expect(r.added).toBe(1)
    expect(r.skipped).toBe(1)
    expect(r.list.map((x) => x.repo.full_name)).toEqual(['c/d', 'A/B'])
  })

  it('不覆盖本地收藏时间 —— 已有条目的 at 保持不变', () => {
    const cur: LocalStar[] = [{ repo: repo('a/b'), at: 111 }]
    const r = mergeStars(cur, [{ repo: repo('a/b'), at: 999 }])
    expect(r.list[0].at).toBe(111)
  })

  it('合并后仍受上限约束，不会把 store 撑爆', () => {
    const cur: LocalStar[] = Array.from({ length: 5 }, (_, i) => ({ repo: repo(`c/r${i}`), at: i }))
    const incoming: LocalStar[] = Array.from({ length: MAX }, (_, i) => ({
      repo: repo(`n/r${i}`),
      at: i,
    }))
    const r = mergeStars(cur, incoming)
    expect(r.list).toHaveLength(MAX)
  })
})

describe('与现有收藏逻辑不冲突', () => {
  it('导入后的列表仍能被 toggle 与集合查询正常处理', () => {
    const parsed = parseStarsFile(JSON.stringify([{ repo: { full_name: 'a/b' } }]), NOW)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(localStarNames(parsed.items).has('a/b')).toBe(true)
    const off = toggleLocalStar(parsed.items, repo('a/b'), NOW)
    expect(off.starred).toBe(false)
    expect(off.list).toHaveLength(0)
  })
})
