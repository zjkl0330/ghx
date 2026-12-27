import { describe, expect, it } from 'vitest'
import {
  APP_CATALOG,
  appUpdateState,
  buildCustomApp,
  compareVersions,
  parseCustomApps,
  pickApkAsset,
  serializeCustomApps,
  type AppCatalogEntry,
} from '../app-updates'
import type { ReleaseAsset } from '../types'

function asset(name: string): ReleaseAsset {
  return { id: Math.random(), name, size: 10, download_count: 0, browser_download_url: `https://x/${name}` }
}

describe('预置应用目录', () => {
  it('包含用户点名的 DSH Go、三月七小助手和 v2rayNG，且包名固定', () => {
    const names = APP_CATALOG.map((a) => a.name)
    expect(names).toContain('DSH Go')
    expect(names).toContain('三月七小助手')
    expect(names).toContain('v2rayNG')
    expect(APP_CATALOG.find((a) => a.id === 'march7th')?.packageName).toBe('top.m7a')
  })

  it('只挑对应资产，排除签名和增量包', () => {
    const entry = APP_CATALOG.find((a) => a.id === 'v2rayng') as AppCatalogEntry
    const got = pickApkAsset(entry, [
      asset('v2rayNG_2.3.15-fdroid_arm64-v8a.apk'),
      asset('v2rayNG_2.3.15_arm64-v8a.apk'),
      asset('v2rayNG_2.3.15_arm64-v8a.apk.sig'),
    ])
    expect(got?.name).toBe('v2rayNG_2.3.15_arm64-v8a.apk')
  })
})

describe('版本判断', () => {
  it('v 前缀、日期版本和补零版本按数值比较', () => {
    expect(compareVersions('v2.3.3', '2.3.3')).toBe(0)
    expect(compareVersions('2026.12.25', 'v2026.12.26')).toBe(-1)
    expect(compareVersions('1.8.1-r6', '2.3.3')).toBe(-1)
    expect(compareVersions('1.2', '1.2.0')).toBe(0)
  })

  it('区分可更新、最新、未安装和没有发行版', () => {
    expect(appUpdateState('2.3.2', 'v2.3.3')).toBe('update')
    expect(appUpdateState('2.3.3', 'v2.3.3')).toBe('current')
    expect(appUpdateState(null, 'v2.3.3')).toBe('not-installed')
    expect(appUpdateState('2.3.3', null)).toBe('no-release')
  })
})

describe('自定义应用', () => {
  it('支持直接粘贴 GitHub 地址，自动拆出 owner/name 并默认用仓库名', () => {
    const built = buildCustomApp({
      repo: 'https://github.com/2dust/v2rayNG.git',
      packageName: 'com.v2ray.ang',
      assetKeywords: 'arm64-v8a, release',
    })
    expect(built.error).toBeUndefined()
    expect(built.entry?.repo).toBe('2dust/v2rayNG')
    expect(built.entry?.name).toBe('v2rayNG')
    expect(built.entry?.assetIncludes).toEqual(['arm64-v8a', 'release'])
    expect(built.entry?.custom).toBe(true)
  })

  it('仓库或包名不合法时给出错误', () => {
    expect(buildCustomApp({ repo: 'not-a-repo', packageName: 'com.a.b' }).error).toContain('owner/name')
    expect(buildCustomApp({ repo: 'a/b', packageName: 'bad' }).error).toContain('包名')
  })

  it('本地保存的数据可以读回，损坏条目会跳过', () => {
    const built = buildCustomApp({
      repo: 'a/b',
      packageName: 'com.a.b',
      name: '测试应用',
      assetKeywords: 'arm64',
    })
    const raw = serializeCustomApps([built.entry!])
    expect(parseCustomApps(raw)).toHaveLength(1)
    expect(parseCustomApps(raw)[0].name).toBe('测试应用')
    expect(parseCustomApps('[{"repo":"bad"}]')).toEqual([])
  })

  it('没填关键字时优先 arm64 / universal，而不是最短的 x86 包', () => {
    const entry = buildCustomApp({ repo: 'a/b', packageName: 'com.a.b' }).entry!
    const got = pickApkAsset(entry, [
      asset('app-x86.apk'),
      asset('app-arm64-v8a.apk'),
      asset('app-universal.apk'),
    ])
    expect(got?.name).toBe('app-arm64-v8a.apk')
  })
})
