import { describe, expect, it } from 'vitest'
import { DEFAULT_TABS, moveTab, normalizeTabs, toggleTab, type TabKey } from '../tabs'

describe('底栏页签', () => {
  it('拖动重排：向前与向后移动', () => {
    const list: TabKey[] = ['repos', 'stars', 'hot', 'dashboard']
    expect(moveTab(list, 0, 2)).toEqual(['stars', 'hot', 'repos', 'dashboard'])
    expect(moveTab(list, 3, 0)).toEqual(['dashboard', 'repos', 'stars', 'hot'])
  })

  it('同位置或越界原样返回（引用不变）', () => {
    const list: TabKey[] = ['repos', 'stars']
    expect(moveTab(list, 1, 1)).toBe(list)
    expect(moveTab(list, -1, 0)).toBe(list)
    expect(moveTab(list, 0, 5)).toBe(list)
  })

  it('归一化、勾选与至少保留一个', () => {
    expect(normalizeTabs('["stars","bogus"]')).toEqual(['stars'])
    expect(normalizeTabs('[]')).toEqual(DEFAULT_TABS)
    expect(toggleTab(['repos'], 'repos')).toEqual(['repos'])
    expect(toggleTab(['repos'], 'stars')).toEqual(['repos', 'stars'])
  })
})
