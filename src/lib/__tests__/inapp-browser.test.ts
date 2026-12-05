import { describe, expect, it, vi } from 'vitest'
import { isNativeShell, openInAppBrowser, routeFor } from '../inapp-browser'

/**
 * 内置浏览器的决策只需要测一件事：什么时候把地址交给系统、什么时候留给自己。
 *
 * 真正的 WebView 行为只能在手表上验；但「装了浏览器的手机不能被夺走」
 * 这条规则是纯函数，必须在这里钉死。
 */
describe('routeFor', () => {
  it('系统能开就交给系统（装了浏览器的手机不被夺走）', () => {
    expect(routeFor(true, 'inApp')).toBe('system')
    expect(routeFor(true, 'none')).toBe('system')
  })

  it('系统开不了时退回内置内核', () => {
    expect(routeFor(false, 'inApp')).toBe('inApp')
  })

  it('下载类链接不许进内置内核，直接判死', () => {
    expect(routeFor(false, 'none')).toBe('none')
  })
})

describe('openInAppBrowser', () => {
  it('网页调试环境退回新标签页', async () => {
    const open = vi.fn(() => null)
    vi.stubGlobal('open', open)
    await openInAppBrowser('https://github.com/zjkl0330/ghx')
    expect(open).toHaveBeenCalledWith(
      'https://github.com/zjkl0330/ghx',
      '_blank',
      'noopener,noreferrer',
    )
    vi.unstubAllGlobals()
  })

  it('vitest 里不是原生壳', () => {
    expect(isNativeShell()).toBe(false)
  })
})
