import { describe, expect, it } from 'vitest'
import { KEYBOARD_MIN, keyboardInset } from '../keyboard'

describe('keyboardInset', () => {
  it('键盘弹起时取视口差值', () => {
    expect(keyboardInset(844, 544)).toBe(300)
    expect(keyboardInset(844, 400)).toBe(444)
  })

  it('地址栏伸缩的几十像素不算键盘', () => {
    expect(keyboardInset(844, 844)).toBe(0)
    expect(keyboardInset(844, 784)).toBe(0)
    expect(keyboardInset(844, 844 - KEYBOARD_MIN + 1)).toBe(0)
  })

  it('刚好到阈值就算键盘', () => {
    expect(keyboardInset(844, 844 - KEYBOARD_MIN)).toBe(KEYBOARD_MIN)
  })

  it('iOS 把可视区整体上移时减掉 offsetTop', () => {
    expect(keyboardInset(844, 544, 60)).toBe(240)
    // offsetTop 把差值压到阈值以下时视为没有键盘
    expect(keyboardInset(844, 784, 100)).toBe(0)
  })

  it('异常输入一律当没键盘', () => {
    expect(keyboardInset(Number.NaN, 500)).toBe(0)
    expect(keyboardInset(844, Number.NaN)).toBe(0)
    expect(keyboardInset(0, 0)).toBe(0)
    expect(keyboardInset(-1, 500)).toBe(0)
    expect(keyboardInset(844, -1)).toBe(0)
    expect(keyboardInset(844, 544, Number.NaN)).toBe(300)
    expect(keyboardInset(844, 544, -80)).toBe(300)
  })

  it('结果取整，避免小数像素抖动', () => {
    expect(keyboardInset(844.6, 544.2)).toBe(300)
  })
})
