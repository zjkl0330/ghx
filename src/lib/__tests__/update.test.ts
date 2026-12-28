import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { EMPTY_STORE, addCustomMirror, effectiveMirrors, resetMirrorRegistry, setMirrorRegistry } from '../mirrors'
import {
  buildMirrorUrl,
  checkForUpdate,
  compareVersions,
  formatBytes,
  formatDate,
  isNewer,
  isPrerelease,
  parseRelease,
  parseVersion,
  pickApk,
  pickAssetFor,
  pickBestRelease,
} from '../update'

describe('parseVersion', () => {
  it('解析带 v 前缀与两段版本', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3])
    expect(parseVersion('1.2')).toEqual([1, 2, 0])
    expect(parseVersion('0.10.7')).toEqual([0, 10, 7])
  })

  it('忽略预发布后缀，只比主线', () => {
    expect(parseVersion('v1.2.3-beta.1')).toEqual([1, 2, 3])
  })

  it('非法输入返回 null 而不是抛错', () => {
    expect(parseVersion('latest')).toBeNull()
    expect(parseVersion('')).toBeNull()
  })
})

describe('compareVersions / isNewer', () => {
  it('按数值而非字典序比较', () => {
    expect(compareVersions('0.10.0', '0.9.9')).toBeGreaterThan(0)
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0)
    expect(compareVersions('0.1.0', '0.2.0')).toBeLessThan(0)
  })

  it('忽略 v 前缀', () => {
    expect(compareVersions('v0.2.0', '0.2.0')).toBe(0)
  })

  it('无法解析时抛错，不静默判为无更新', () => {
    expect(() => compareVersions('abc', '1.0.0')).toThrow()
  })

  it('isNewer 对坏版本号返回 false 而非崩溃', () => {
    expect(isNewer('abc', '0.1.0')).toBe(false)
    expect(isNewer('0.2.0', '0.1.0')).toBe(true)
  })

  it('同号时正式版算作高于预发布', () => {
    // 测试通道用户不能被卡在 beta 上：1.2.0 发布后要能收到
    expect(isNewer('1.2.0', '1.2.0-beta.1')).toBe(true)
    expect(isNewer('1.2.0-beta.2', '1.2.0-beta.1')).toBe(false)
    expect(isNewer('1.2.0-beta.1', '1.2.0')).toBe(false)
  })

  it('isPrerelease 只认版本号里的后缀', () => {
    expect(isPrerelease('v1.2.3-beta.1')).toBe(true)
    expect(isPrerelease('1.2.3')).toBe(false)
    expect(isPrerelease('')).toBe(false)
  })
})

describe('buildMirrorUrl', () => {
  afterAll(() => resetMirrorRegistry())

  it('拼出加速前缀的下载路径', () => {
    expect(
      buildMirrorUrl('https://self.example.com', '827802685', 'ghx', 'v0.2.0', 'ghx-0.2.0.apk'),
    ).toBe('https://self.example.com/827802685/ghx/releases/download/v0.2.0/ghx-0.2.0.apk')
  })

  it('url 风格站点拼成完整 GitHub 地址', () => {
    setMirrorRegistry(
      effectiveMirrors(addCustomMirror(EMPTY_STORE, { base: 'https://gh-proxy.com', style: 'url' })),
    )
    expect(buildMirrorUrl('https://gh-proxy.com', '827802685', 'ghx', 'v0.2.0', 'x.apk')).toBe(
      'https://gh-proxy.com/https://github.com/827802685/ghx/releases/download/v0.2.0/x.apk',
    )
  })

  it('容忍前缀结尾多余斜杠，不产生 //', () => {
    expect(buildMirrorUrl('https://m.example.com///', 'a', 'b', 'v1', 'x.apk')).toBe(
      'https://m.example.com/a/b/releases/download/v1/x.apk',
    )
  })

  it('对空格等字符做编码', () => {
    expect(buildMirrorUrl('https://m', 'a', 'b', 'v1', 'my app.apk')).toContain('my%20app.apk')
  })
})

describe('pickApk', () => {
  it('优先取体积最大的 apk', () => {
    const got = pickApk([
      { name: 'a.apk', size: 100, browser_download_url: 'u1' },
      { name: 'b.apk', size: 900, browser_download_url: 'u2' },
      { name: 'source.zip', size: 5000, browser_download_url: 'u3' },
    ])
    expect(got?.name).toBe('b.apk')
  })

  it('没有 apk 时返回 null，不拿源码包顶替', () => {
    expect(pickApk([{ name: 'source.zip', size: 1, browser_download_url: 'u' }])).toBeNull()
  })

  /*
   * 每个 Release 放两个 APK：完整版与手表版（-mini）。选错的后果不是装不上，
   * 而是手表上白下 20 MB —— 所以两个方向都要钉住。
   */
  const both = [
    { name: 'ghx-1.5.3-debug.apk', size: 21_000_000, browser_download_url: 'full' },
    { name: 'ghx-1.5.3-mini-debug.apk', size: 6_000_000, browser_download_url: 'mini' },
  ]

  it('完整版跳过 -mini 包', () => {
    expect(pickApk(both, 'full')?.name).toBe('ghx-1.5.3-debug.apk')
  })

  it('手表版取 -mini 包，哪怕完整版更大', () => {
    expect(pickApk(both, 'mini')?.name).toBe('ghx-1.5.3-mini-debug.apk')
  })

  it('只有完整版时手表版回退，不把更新链路掐断', () => {
    const fullOnly = [both[0]]
    expect(pickApk(fullOnly, 'mini')?.name).toBe('ghx-1.5.3-debug.apk')
  })

  it('只有 mini 包时完整版也回退，不至于提示「没有安装包」', () => {
    expect(pickApk([both[1]], 'full')?.name).toBe('ghx-1.5.3-mini-debug.apk')
  })

  it('mini 的两种命名都能认出来（-mini.apk 与 -mini-debug.apk）', () => {
    expect(pickApk([{ name: 'ghx-1.5.3-mini.apk', size: 5, browser_download_url: 'x' }], 'mini')?.name).toBe(
      'ghx-1.5.3-mini.apk',
    )
  })
})

describe('parseRelease', () => {
  /* 用户填过站之后的状态：一个能翻页的自建站 + 一个纯下载型反代 */
  beforeAll(() => {
    const store = addCustomMirror(
      addCustomMirror(EMPTY_STORE, { base: 'https://self.example.com', style: 'path', page: true }),
      { base: 'https://gh-proxy.com', style: 'url' },
    )
    setMirrorRegistry(effectiveMirrors(store))
  })

  afterAll(() => resetMirrorRegistry())

  const base = {
    tag_name: 'v0.2.0',
    name: 'ghx 0.2.0',
    body: '### 新增\n- 检查更新',
    published_at: '2026-11-02T10:00:00Z',
    assets: [{ name: 'ghx-0.2.0.apk', size: 4_400_000, browser_download_url: 'https://github.com/x/y.apk' }],
  }

  it('生成加速下载地址与官方兜底地址', () => {
    const info = parseRelease(base, 'https://self.example.com')
    expect(info?.version).toBe('0.2.0')
    expect(info?.downloadUrl).toBe(
      'https://self.example.com/zjkl0330/ghx/releases/download/v0.2.0/ghx-0.2.0.apk',
    )
    expect(info?.fallbackUrl).toBe('https://github.com/x/y.apk')
  })

  it('带出可直接打开的 Release 页面', () => {
    const info = parseRelease(base, 'https://self.example.com')
    expect(info?.releasePage).toBe('https://self.example.com/zjkl0330/ghx/releases/tag/v0.2.0')
  })

  it('纯下载型镜像的 Release 页面退回自建站点，按钮不会 403', () => {
    const info = parseRelease(base, 'https://gh-proxy.com')
    expect(info?.releasePage).toBe('https://self.example.com/zjkl0330/ghx/releases/tag/v0.2.0')
  })

  it('draft 版本对外不可见，直接丢弃', () => {
    expect(parseRelease({ ...base, draft: true }, 'https://m')).toBeNull()
  })

  it('tag 不可解析时返回 null', () => {
    expect(parseRelease({ ...base, tag_name: 'nightly' }, 'https://m')).toBeNull()
  })
})

describe('checkForUpdate', () => {
  function res(status: number, body: unknown, headers: Record<string, string> = {}) {
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: new Headers(headers),
      json: async () => body,
      text: async () => JSON.stringify(body),
    } as unknown as Response
  }

  it('远端版本更高时判定有更新', async () => {
    const fetchImpl = vi.fn(async () =>
      res(200, {
        tag_name: 'v0.3.0',
        body: 'fix',
        published_at: '2026-11-02T10:00:00Z',
        assets: [{ name: 'ghx-0.3.0.apk', size: 1, browser_download_url: 'u' }],
      }),
    )
    const { result, error } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toBeNull()
    expect(result?.hasUpdate).toBe(true)
    expect(result?.latest).toBe('0.3.0')
  })

  it('版本相同时不提示更新', async () => {
    const fetchImpl = vi.fn(async () => res(200, { tag_name: 'v0.2.0', assets: [] }))
    const { result } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result?.hasUpdate).toBe(false)
    expect(result?.info?.downloadUrl).toBeNull()
  })

  it('404 表示还没有正式版，按「无需更新」处理而不是报错', async () => {
    const fetchImpl = vi.fn(async () => res(404, { message: 'Not Found' }))
    const { result, error } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toBeNull()
    expect(result?.hasUpdate).toBe(false)
    expect(result?.latest).toBeNull()
    expect(result?.current).toBe('0.2.0')
  })

  it('预发布的 release 不算更新', async () => {
    // 正常情况下 /releases/latest 不会返回预发布，这里防的是接口口径变化
    expect(parseRelease({ tag_name: 'v9.9.9', prerelease: true, assets: [] }, 'https://x')).toBeNull()
    const fetchImpl = vi.fn(async () => res(200, { tag_name: 'v9.9.9', prerelease: true, assets: [] }))
    const { result, error } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toBeNull()
    expect(result?.hasUpdate).toBe(false)
    expect(result?.latest).toBeNull()
  })

  it('限流时提示等待，而不是报网络错误', async () => {
    const fetchImpl = vi.fn(async () => res(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0' }))
    const { error } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toContain('限流')
  })

  it('网络异常返回结构化文案，不抛出', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    const { result, error } = await checkForUpdate({
      current: '0.2.0',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result).toBeNull()
    expect(error).toContain('网络')
  })

  it('测试通道读列表接口，并把预发布算进候选', async () => {
    const fetchImpl = vi.fn(async () =>
      res(200, [
        {
          tag_name: 'v0.3.0',
          prerelease: false,
          assets: [{ name: 'ghx-0.3.0.apk', size: 10, browser_download_url: 'u' }],
        },
        {
          tag_name: 'v0.4.0-beta.1',
          prerelease: true,
          body: 'beta',
          assets: [{ name: 'ghx-0.4.0-beta.1.apk', size: 10, browser_download_url: 'u2' }],
        },
      ]),
    )
    const { result, error } = await checkForUpdate({
      current: '0.3.0',
      channel: 'beta',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toBeNull()
    expect(result?.channel).toBe('beta')
    expect(result?.hasUpdate).toBe(true)
    expect(result?.latest).toBe('0.4.0')
    expect(result?.info?.prerelease).toBe(true)
    const url = (fetchImpl.mock.calls[0] as unknown[])[0] as string
    expect(url).toContain('/releases?per_page=30')
  })

  it('测试通道列表为空时按「无更新」处理，不报错', async () => {
    const fetchImpl = vi.fn(async () => res(200, []))
    const { result, error } = await checkForUpdate({
      current: '0.3.0',
      channel: 'beta',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(error).toBeNull()
    expect(result?.hasUpdate).toBe(false)
    expect(result?.channel).toBe('beta')
  })

  it('正式通道仍只认 /latest，不把 beta 当更新', async () => {
    const fetchImpl = vi.fn(async () => res(200, { tag_name: 'v9.9.9', prerelease: true, assets: [] }))
    const { result } = await checkForUpdate({
      current: '0.3.0',
      channel: 'stable',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    expect(result?.hasUpdate).toBe(false)
    expect(result?.channel).toBe('stable')
  })

  it('使用配置的 API 基址与仓库', async () => {
    const fetchImpl = vi.fn(async () => res(200, { tag_name: 'v0.2.0', assets: [] }))
    await checkForUpdate({
      current: '0.2.0',
      apiBase: 'https://mirror.example.com/api/',
      owner: 'o',
      repo: 'r',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })
    const url = (fetchImpl.mock.calls[0] as unknown[])[0] as string
    expect(url).toBe('https://mirror.example.com/api/repos/o/r/releases/latest')
  })
})

describe('格式化', () => {
  it('字节数按 MB/KB 展示', () => {
    expect(formatBytes(0)).toBe('未知大小')
    expect(formatBytes(512 * 1024)).toBe('512 KB')
    expect(formatBytes(4_400_000)).toBe('4.2 MB')
  })

  it('日期截到天', () => {
    expect(formatDate('2026-11-02T10:00:00Z')).toMatch(/^2026-11-0[12]$/)
    expect(formatDate('')).toBe('')
  })
})

describe('pickBestRelease（测试通道）', () => {
  const apk = [{ name: 'ghx.apk', size: 10, browser_download_url: 'u' }]
  const rel = (tag: string, extra: Record<string, unknown> = {}) => ({
    tag_name: tag,
    assets: apk,
    published_at: '2026-11-20T10:00:00Z',
    ...extra,
  })

  it('按版本号取最高，不按接口返回顺序', () => {
    // 补发的低版本 hotfix 会排在列表最前面，照单全收会把用户往回拽
    const got = pickBestRelease(
      [rel('v1.1.2'), rel('v1.2.0-beta.1', { prerelease: true }), rel('v1.1.9')],
      'https://m',
    )
    expect(got?.tag).toBe('v1.2.0-beta.1')
    expect(got?.prerelease).toBe(true)
  })

  it('接口没标 prerelease 时，按 tag 后缀也认得出预发布', () => {
    expect(parseRelease(rel('v1.2.0-beta.1'), 'https://m', { allowPrerelease: true })?.prerelease).toBe(true)
  })

  it('同号时正式版优先于预发布', () => {
    const got = pickBestRelease(
      [rel('v1.2.0-beta.1', { prerelease: true }), rel('v1.2.0')],
      'https://m',
    )
    expect(got?.tag).toBe('v1.2.0')
    expect(got?.prerelease).toBe(false)
  })

  it('丢掉 draft 与无法解析的 tag', () => {
    const got = pickBestRelease([rel('v9.9.9', { draft: true }), rel('nightly'), rel('v1.0.1')], 'https://m')
    expect(got?.tag).toBe('v1.0.1')
  })

  it('全是不可用时返回 null', () => {
    expect(pickBestRelease([], 'https://m')).toBeNull()
    expect(pickBestRelease([rel('nightly')], 'https://m')).toBeNull()
  })
})

describe('按平台挑安装包（R9）', () => {
  const a = (name: string, size: number) => ({ name, size, browser_download_url: 'https://x/' + name })

  it('Windows 只认 .exe，且跳过 electron-builder 的 blockmap', () => {
    const assets = [a('ghx Setup 2.1.5.exe', 90), a('ghx Setup 2.1.5.exe.blockmap', 1)]
    expect(pickAssetFor('windows', assets)?.name).toBe('ghx Setup 2.1.5.exe')
  })

  it('有 x64 与 arm64 时优先 x64 —— 装错架构会直接闪退', () => {
    const assets = [a('ghx-arm64.exe', 120), a('ghx-x64.exe', 100)]
    expect(pickAssetFor('windows', assets)?.name).toBe('ghx-x64.exe')
  })

  it('只有 arm64 时也接受，不能因为「不是 x64」就当没有包', () => {
    const assets = [a('ghx-arm64.exe', 120)]
    expect(pickAssetFor('windows', assets)?.name).toBe('ghx-arm64.exe')
  })

  it('macOS 认 dmg / zip，Linux 认 AppImage / deb / tar.gz', () => {
    expect(pickAssetFor('macos', [a('ghx.dmg', 80), a('ghx.zip', 70)])?.name).toBe('ghx.dmg')
    expect(pickAssetFor('macos', [a('ghx.zip', 70)])?.name).toBe('ghx.zip')
    expect(pickAssetFor('linux', [a('ghx.AppImage', 80)])?.name).toBe('ghx.AppImage')
    expect(pickAssetFor('linux', [a('ghx.deb', 60)])?.name).toBe('ghx.deb')
  })

  it('平台对不上就是 null，交给界面说「没有对应安装包」', () => {
    const onlyApk = [a('ghx.apk', 60)]
    expect(pickAssetFor('windows', onlyApk)).toBeNull()
    expect(pickAssetFor('linux', onlyApk)).toBeNull()
  })

  it('安卓仍走原规则：完整版优先，没有完整版才退到 mini', () => {
    const both = [a('ghx-2.1.5-mini.apk', 30), a('ghx-2.1.5.apk', 60)]
    expect(pickAssetFor('android', both)?.name).toBe('ghx-2.1.5.apk')
    expect(pickAssetFor('android', both, 'mini')?.name).toBe('ghx-2.1.5-mini.apk')
  })

  it('parseRelease 按目标平台带出对应资产', () => {
    const raw = {
      tag_name: 'v2.1.6',
      assets: [a('ghx-2.1.6.apk', 60), a('ghx Setup 2.1.6.exe', 90)],
    }
    const win = parseRelease(raw, 'https://github.com', { target: 'windows' })
    expect(win?.asset?.name).toBe('ghx Setup 2.1.6.exe')
    const android = parseRelease(raw, 'https://github.com', { target: 'android' })
    expect(android?.asset?.name).toBe('ghx-2.1.6.apk')
    // 没给 target 时按当前壳推断；测试环境是 node，shellKind 不是 desktop → android
    expect(parseRelease(raw, 'https://github.com')?.asset?.name).toBe('ghx-2.1.6.apk')
  })
})
