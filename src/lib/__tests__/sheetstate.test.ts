import { beforeEach, describe, expect, it } from 'vitest'
import { forget, forgetAll, forgetPrefix, recall, recallScroll, remember, rememberScroll } from '../sheetstate'

describe('sheetstate 会话内的面板状态', () => {
  beforeEach(() => forgetAll())

  it('没存过时给 fallback，且不把 fallback 写进去', () => {
    expect(recall('a', 'x')).toBe('x')
    expect(recall('a', 'y')).toBe('y')
  })

  it('存过就原样读回', () => {
    remember('shop:q', 'vscode')
    expect(recall('shop:q', '')).toBe('vscode')
  })

  it('remember 返回传入的值，方便塞进 setState', () => {
    expect(remember('k', 3)).toBe(3)
  })

  it('假值也算「存过」：空串、0、false 不该被 fallback 顶掉', () => {
    remember('q', '')
    remember('n', 0)
    remember('b', false)
    expect(recall('q', 'default')).toBe('')
    expect(recall('n', 99)).toBe(0)
    expect(recall('b', true)).toBe(false)
  })

  it('forget 只清一个键', () => {
    remember('a', 1)
    remember('b', 2)
    forget('a')
    expect(recall('a', null)).toBeNull()
    expect(recall('b', null)).toBe(2)
  })

  it('forgetPrefix 按前缀清，不误伤同前缀以外的键', () => {
    remember('forks:list:a/b', [1])
    remember('forks:scroll:a/b', 40)
    remember('shop:q', 'x')
    forgetPrefix('forks:')
    expect(recall('forks:list:a/b', null)).toBeNull()
    expect(recall('forks:scroll:a/b', null)).toBeNull()
    expect(recall('shop:q', null)).toBe('x')
  })

  it('滚动位置：负值与 NaN 一律不收', () => {
    rememberScroll('s', 120)
    rememberScroll('s', -30)
    rememberScroll('s', Number.NaN)
    expect(recallScroll('s')).toBe(120)
  })

  it('滚动位置：没记过或非数字都给 0', () => {
    expect(recallScroll('none')).toBe(0)
    remember('bad', 'abc')
    expect(recallScroll('bad')).toBe(0)
  })
})
