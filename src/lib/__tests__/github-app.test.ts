import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => false),
  open: vi.fn(async (_opts: { url: string }) => ({ opened: true, package: 'com.github.android' })),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: mocks.isNativePlatform },
  registerPlugin: () => ({ open: mocks.open }),
}))

import { hasGithubApp, isGithubWebUrl, openInGithubApp, repoWebUrl } from '../github-app'

beforeEach(() => {
  mocks.isNativePlatform.mockReturnValue(false)
  mocks.open.mockReset()
  mocks.open.mockResolvedValue({ opened: true, package: 'com.github.android' })
  // 门面判定壳时优先读 globalThis.Capacitor（原生壳与单测注入的位置），
  // 真实 @capacitor/core 也会把自己挂到那里，必须盖掉才认得出「原生端」
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => mocks.isNativePlatform(),
    getPlatform: () => (mocks.isNativePlatform() ? 'android' : 'web'),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('isGithubWebUrl', () => {
  it('认 github.com 与 gist.github.com 的 https 地址', () => {
    expect(isGithubWebUrl('https://github.com/zjkl0330/ghx')).toBe(true)
    expect(isGithubWebUrl('https://github.com/zjkl0330/ghx/tree/main/src')).toBe(true)
    expect(isGithubWebUrl('https://gist.github.com/zjkl0330/abc123')).toBe(true)
    expect(isGithubWebUrl('https://GitHub.com/zjkl0330/ghx?tab=readme')).toBe(true)
  })

  it('挡掉非 https、非 GitHub 主机与只有域名没有路径的地址', () => {
    expect(isGithubWebUrl('http://github.com/zjkl0330/ghx')).toBe(false)
    expect(isGithubWebUrl('https://evil.com/github.com/zjkl0330')).toBe(false)
    expect(isGithubWebUrl('https://github.com.evil.com/zjkl0330')).toBe(false)
    expect(isGithubWebUrl('https://api.github.com/repos/zjkl0330/ghx')).toBe(false)
    expect(isGithubWebUrl('https://github.com/')).toBe(false)
    // 带 userinfo 的地址会被解析成 github.com 主机，和原生侧一样挡掉
    expect(isGithubWebUrl('https://evil.com@github.com/zjkl0330/ghx')).toBe(false)
    expect(isGithubWebUrl('https://github.com')).toBe(false)
    expect(isGithubWebUrl('')).toBe(false)
    expect(isGithubWebUrl('不是地址')).toBe(false)
  })

  it('挡掉能执行脚本的伪协议', () => {
    // 这条是安全红线：原样进 location.assign 就等于自己开脚本执行口
    expect(isGithubWebUrl('javascript:alert(1)')).toBe(false)
    expect(isGithubWebUrl('javascript:location="https://github.com/a/b"')).toBe(false)
    expect(isGithubWebUrl('data:text/html,<script>x</script>')).toBe(false)
    expect(isGithubWebUrl('intent://github.com/a/b#Intent;end')).toBe(false)
  })
})

describe('repoWebUrl', () => {
  it('owner/name 拼成网页地址', () => {
    expect(repoWebUrl('zjkl0330/ghx')).toBe('https://github.com/zjkl0330/ghx')
    expect(repoWebUrl('  zjkl0330/ghx  ')).toBe('https://github.com/zjkl0330/ghx')
    expect(repoWebUrl('a.b/c-d_e')).toBe('https://github.com/a.b/c-d_e')
  })

  it('名字不合法时给 null，不拼坏地址', () => {
    expect(repoWebUrl('')).toBeNull()
    expect(repoWebUrl('ghx')).toBeNull()
    expect(repoWebUrl('a/b/c')).toBeNull()
    expect(repoWebUrl('a b/ghx')).toBeNull()
    expect(repoWebUrl('zjkl0330/')).toBeNull()
    expect(repoWebUrl('../etc')).toBeNull()
    expect(repoWebUrl('../../x')).toBeNull()
  })
})

describe('hasGithubApp', () => {
  it('桌面壳上没有 GitHub App', () => {
    vi.stubGlobal('window', { ghxDesktop: { desktop: true } })
    expect(hasGithubApp()).toBe(false)
  })

  it('安卓原生与手机浏览器都按「能唤起」算', () => {
    vi.stubGlobal('window', {})
    expect(hasGithubApp()).toBe(true)
    vi.stubGlobal('window', { ghxDesktop: { desktop: false } })
    expect(hasGithubApp()).toBe(true)
  })

  it('没有 window（node 单测环境）时不炸，按不能唤起处理', () => {
    expect(hasGithubApp()).toBe(false)
  })
})

describe('openInGithubApp', () => {
  it('地址不合法直接拒绝，不碰 window', async () => {
    const open = vi.fn()
    vi.stubGlobal('open', open)
    await expect(openInGithubApp('javascript:alert(1)')).resolves.toBe(false)
    await expect(openInGithubApp('https://evil.com/a/b')).resolves.toBe(false)
    expect(open).not.toHaveBeenCalled()
  })

  it('网页端开新标签，并把 opener 掐掉；被拦时返回 false', async () => {
    const child = { opener: {} as unknown }
    const open = vi.fn((): { opener: unknown } | null => child)
    vi.stubGlobal('open', open)
    await expect(openInGithubApp('https://github.com/zjkl0330/ghx')).resolves.toBe(true)
    expect(open).toHaveBeenCalledWith('https://github.com/zjkl0330/ghx', '_blank')
    // 新标签不许回头操作本页
    expect(child.opener).toBeNull()

    open.mockReturnValue(null)
    await expect(openInGithubApp('https://github.com/zjkl0330/ghx')).resolves.toBe(false)
  })

  it('原生端优先走 GithubApp 插件，成功时不再改 WebView 地址', async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    await expect(openInGithubApp('https://github.com/zjkl0330/ghx')).resolves.toBe(true)
    expect(mocks.open).toHaveBeenCalledWith({ url: 'https://github.com/zjkl0330/ghx' })
    expect(assign).not.toHaveBeenCalled()
  })

  it('原生端插件明确报告没打开时退回隐式跳转', async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    mocks.open.mockResolvedValue({ opened: false, package: 'com.github.android' })
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    await expect(openInGithubApp('https://github.com/zjkl0330/ghx')).resolves.toBe(true)
    expect(assign).toHaveBeenCalledWith('https://github.com/zjkl0330/ghx')
  })

  it('原生端插件抛错时同样退回隐式跳转，不让点击没反应', async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    mocks.open.mockRejectedValue(new Error('not implemented'))
    const assign = vi.fn()
    vi.stubGlobal('location', { assign })
    await expect(openInGithubApp('https://github.com/zjkl0330/ghx')).resolves.toBe(true)
    expect(assign).toHaveBeenCalledWith('https://github.com/zjkl0330/ghx')
  })
})
