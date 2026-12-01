import { describe, expect, it } from 'vitest'
import { languageShares } from '../lang-share'
import { langColor, LANG_UNKNOWN } from '../lang-color'

const sum = (rows: { pct: number }[]) => rows.reduce((n, r) => n + r.pct, 0)

describe('languageShares', () => {
  it('按字节降序，百分比加起来正好 100', () => {
    const rows = languageShares({ TypeScript: 8000, CSS: 1500, HTML: 500 })
    expect(rows.map((r) => r.name)).toEqual(['TypeScript', 'CSS', 'HTML'])
    expect(rows.map((r) => r.pct)).toEqual([80, 15, 5])
    expect(sum(rows)).toBeCloseTo(100, 6)
  })

  it('除不尽时差额补给最大项，不出现 99.9 / 100.1', () => {
    const rows = languageShares({ A: 1, B: 1, C: 1 })
    expect(sum(rows)).toBeCloseTo(100, 6)
    // 三个均分：33.4 / 33.3 / 33.3
    expect(rows[0].pct).toBe(33.4)
    expect(rows[1].pct).toBe(33.3)
  })

  it('单语言就是 100%，不会因为只剩一项而算成 0', () => {
    expect(languageShares({ Go: 42 })).toEqual([
      { name: 'Go', bytes: 42, pct: 100, color: langColor('Go') },
    ])
  })

  it('超过 limit 合并成「其它 N 种」，并排在最后', () => {
    const rows = languageShares(
      { A: 500, B: 300, C: 100, D: 60, E: 30, F: 10 },
      4,
    )
    expect(rows).toHaveLength(5)
    expect(rows.map((r) => r.name)).toEqual(['A', 'B', 'C', 'D', '其它'])
    expect(rows[4]).toMatchObject({ rest: true, restCount: 2, bytes: 40 })
    expect(sum(rows)).toBeCloseTo(100, 6)
  })

  it('尾巴只剩一门时用真名，超过一门才叫「其它 N 种」', () => {
    const one = languageShares({ A: 90, B: 5, C: 5 }, 2)
    expect(one.map((r) => r.name)).toEqual(['A', 'B', 'C'])
    expect(one[2].rest).toBeUndefined()

    const two = languageShares({ A: 90, B: 4, C: 3, D: 3 }, 2)
    expect(two.map((r) => r.name)).toEqual(['A', 'B', '其它'])
    expect(two[2]).toMatchObject({ rest: true, restCount: 2, bytes: 6 })
  })

  it('0 字节、负数、NaN 全部丢掉（GitHub 会给空目录 0 字节）', () => {
    const rows = languageShares({ A: 10, Zero: 0, Neg: -5, Bad: Number.NaN, B: 10 })
    expect(rows.map((r) => r.name)).toEqual(['A', 'B'])
    expect(rows.map((r) => r.pct)).toEqual([50, 50])
  })

  it('字节相同按名字排，保证每次打开顺序一致', () => {
    const a = languageShares({ Zebra: 10, Apple: 10, Mango: 10 })
    const b = languageShares({ Mango: 10, Zebra: 10, Apple: 10 })
    expect(a.map((r) => r.name)).toEqual(['Apple', 'Mango', 'Zebra'])
    expect(b.map((r) => r.name)).toEqual(['Apple', 'Mango', 'Zebra'])
  })

  it('空输入 / 脏输入不抛，返回空数组', () => {
    expect(languageShares(null)).toEqual([])
    expect(languageShares(undefined)).toEqual([])
    expect(languageShares({})).toEqual([])
    expect(languageShares('x' as unknown as Record<string, number>)).toEqual([])
    expect(languageShares({ A: 0 })).toEqual([])
  })

  it('未知语言用灰色兜底，收录的用 linguist 色', () => {
    const rows = languageShares({ Rust: 1, 'Some Weird Lang': 1 })
    expect(rows[0].color).toBe('#dea584')
    expect(rows[1].color).toBe(LANG_UNKNOWN)
  })

  it('limit 非法时至少留一门，不会返回空列表', () => {
    expect(languageShares({ A: 5, B: 5 }, 0).map((r) => r.name)).toEqual(['A', 'B'])
    expect(languageShares({ A: 5, B: 5 }, -3).map((r) => r.name)).toEqual(['A', 'B'])
  })
})
