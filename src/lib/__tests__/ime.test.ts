import { describe, expect, it } from 'vitest'
import { isCommitEnter, isImeComposing } from '../ime'

describe('输入法组合态', () => {
  it('组合中（标准 isComposing）', () => {
    expect(isImeComposing({ key: 'Enter', isComposing: true })).toBe(true)
  })

  it('React 合成事件：属性挂在 nativeEvent 上', () => {
    expect(isImeComposing({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(true)
  })

  it('只给 229 的旧 WebView', () => {
    expect(isImeComposing({ key: 'Enter', keyCode: 229 })).toBe(true)
  })

  it('普通按键', () => {
    expect(isImeComposing({ key: 'a', keyCode: 65 })).toBe(false)
    expect(isImeComposing(null)).toBe(false)
    expect(isImeComposing(undefined)).toBe(false)
  })
})

describe('回车提交', () => {
  it('组合中的回车不提交 —— 那是「选词上屏」', () => {
    expect(isCommitEnter({ key: 'Enter', isComposing: true })).toBe(false)
    expect(isCommitEnter({ key: 'Enter', nativeEvent: { isComposing: true } })).toBe(false)
    expect(isCommitEnter({ key: 'Enter', keyCode: 229 })).toBe(false)
  })

  it('组合结束后的回车照常提交', () => {
    expect(isCommitEnter({ key: 'Enter' })).toBe(true)
  })

  it('别的键都不算提交', () => {
    expect(isCommitEnter({ key: 'a' })).toBe(false)
    expect(isCommitEnter({ key: 'Escape' })).toBe(false)
    expect(isCommitEnter(null)).toBe(false)
  })
})
