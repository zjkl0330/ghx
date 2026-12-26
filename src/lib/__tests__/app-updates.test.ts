import { describe, expect, it } from 'vitest'
import {
  APP_CATALOG,
  appUpdateState,
  compareVersions,
  pickApkAsset,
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
