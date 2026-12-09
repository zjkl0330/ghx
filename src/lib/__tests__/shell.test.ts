import { describe, expect, it, vi } from 'vitest'
import { shellKindOf } from '../shell'

describe('壳判定', () => {
  it('鸿蒙标记优先于一切 —— ArkWeb 里 Capacitor 只会说 web', () => {
    expect(shellKindOf({ harmony: true, platform: 'web' })).toBe('harmony')
    // 就算某天 Capacitor 认出了 android，鸿蒙标记仍然优先
    expect(shellKindOf({ harmony: true, platform: 'android' })).toBe('harmony')
  })

  it('桌面不算原生：桌面上的更新与下载另有逻辑', () => {
    expect(shellKindOf({ desktop: true, platform: 'web' })).toBe('desktop')
  })

  it('Android / iOS 照旧', () => {
    expect(shellKindOf({ platform: 'android' })).toBe('android')
    expect(shellKindOf({ platform: 'ios' })).toBe('ios')
  })

  it('其余都是网页', () => {
    expect(shellKindOf({})).toBe('web')
    expect(shellKindOf({ platform: 'web' })).toBe('web')
  })

  it('桌面标记不会把鸿蒙吞掉（顺序：鸿蒙 > 桌面）', () => {
    expect(shellKindOf({ harmony: true, desktop: true })).toBe('harmony')
  })
})

describe('全局标记的读取', () => {
  it('没有注入时判成 web', async () => {
    vi.resetModules()
    const m = await import('../shell')
    expect(m.shellKind()).toBe('web')
    expect(m.isNativeShell()).toBe(false)
    expect(m.isHarmony()).toBe(false)
  })

  it('globalThis.Capacitor 注入优先于模块单例（原生壳与单测都走这里）', async () => {
    vi.resetModules()
    vi.stubGlobal('Capacitor', { getPlatform: () => 'android' })
    const m = await import('../shell')
    expect(m.shellKind()).toBe('android')
    expect(m.isNativeShell()).toBe(true)
    vi.unstubAllGlobals()
  })

  it('只注入 isNativePlatform 的老壳：按 android 处理', async () => {
    vi.resetModules()
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true })
    const m = await import('../shell')
    expect(m.shellKind()).toBe('android')
    vi.unstubAllGlobals()
  })

  it('注入 __ghxHarmony 后判成鸿蒙原生', async () => {
    vi.resetModules()
    vi.stubGlobal('__ghxHarmony', { native: true })
    const m = await import('../shell')
    expect(m.shellKind()).toBe('harmony')
    expect(m.isNativeShell()).toBe(true)
    expect(m.isHarmony()).toBe(true)
    vi.unstubAllGlobals()
  })
})
