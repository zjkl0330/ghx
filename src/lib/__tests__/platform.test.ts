import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CAPABILITY_SUPPORT,
  SHELL_LABEL,
  can,
  canOn,
  clipboardNativeWriter,
  exitApp,
  onAppStateChange,
  onBackPressed,
  platformLabel,
  readClipboardText,
  shellKind,
} from '../platform'
import { CAPABILITY_LABEL, type Capability, type ShellKind } from '../platform/types'

/**
 * 平台门面要钉死两件事：
 *
 *   1. 矩阵本身 —— 哪个壳有什么，桌面绝不能凭空多出手机专属能力；
 *   2. 降级路径 —— 不支持时必须给一句人话，而不是「按下去没反应」。
 *
 * 真机行为验不了（插件在原生侧），但「谁能做什么」是纯表，必须在这里锁住。
 */
const KINDS: readonly ShellKind[] = ['android', 'ios', 'harmony', 'desktop', 'web']
const CAPS = Object.keys(CAPABILITY_SUPPORT) as Capability[]

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('能力矩阵', () => {
  it('每个能力都写了中文标签，每个壳都有名字', () => {
    for (const cap of CAPS) expect(CAPABILITY_LABEL[cap]).toBeTruthy()
    for (const kind of KINDS) expect(SHELL_LABEL[kind]).toBeTruthy()
  })

  it('矩阵里只出现合法的壳名', () => {
    for (const cap of CAPS) {
      for (const kind of CAPABILITY_SUPPORT[cap]) expect(KINDS).toContain(kind)
    }
  })

  it('安卓是全能力壳：只有它同时有安装器、沉浸式与本机应用列表', () => {
    for (const cap of CAPS) expect(canOn('android', cap)).toBe(true)
    expect(canOn('ios', 'apkInstall')).toBe(false)
    expect(canOn('ios', 'immersive')).toBe(false)
    expect(canOn('ios', 'installedApps')).toBe(false)
  })

  it('桌面与网页不会凭空多出手机专属能力', () => {
    const phoneOnly: Capability[] = [
      'apkInstall',
      'immersive',
      'installedApps',
      'fileExport',
      'inAppBrowser',
      'hardwareBack',
      'clipboardRead',
      'appState',
    ]
    // 应用内下载在桌面走主进程 IPC（desktop-download.ts），手机走原生插件；
    // 这里校验两条通道的矩阵：桌面有、网页没有。
    expect(canOn('desktop', 'nativeDownload')).toBe(true)
    expect(canOn('web', 'nativeDownload')).toBe(false)
    for (const cap of phoneOnly) {
      expect(canOn('desktop', cap)).toBe(false)
      expect(canOn('web', cap)).toBe(false)
    }
  })

  it('鸿蒙只有写剪贴板、返回键、退出这三条，别的都得降级', () => {
    const has: Capability[] = ['clipboardWrite', 'hardwareBack', 'exitApp']
    for (const cap of CAPS) expect(canOn('harmony', cap)).toBe(has.includes(cap))
  })

  it('网页端只剩写剪贴板', () => {
    expect(canOn('web', 'clipboardWrite')).toBe(true)
    expect(CAPS.filter((c) => canOn('web', c))).toEqual(['clipboardWrite'])
  })
})

describe('按当前壳降级', () => {
  it('桌面壳：应用内下载可用，其余手机能力仍降级', async () => {
    vi.stubGlobal('ghxDesktop', { desktop: true })
    expect(shellKind()).toBe('desktop')
    expect(platformLabel()).toBe('desktop')
    expect(can('nativeDownload')).toBe(true)
    expect(can('fileExport')).toBe(false)
    await expect(exitApp()).rejects.toThrow('当前环境（桌面版）不支持退出应用')
  })

  it('网页端：读剪贴板直接拒绝，抛的错带能力名', async () => {
    expect(shellKind()).toBe('web')
    await expect(readClipboardText()).rejects.toMatchObject({ name: 'CapabilityError', capability: 'clipboardRead' })
    expect(clipboardNativeWriter()).toBeUndefined()
  })

  it('网页端：订阅前后台事件给的是空取消函数，不会炸', () => {
    const off = onAppStateChange(() => {})
    expect(typeof off).toBe('function')
    expect(() => off()).not.toThrow()
  })

  it('网页端：返回键订阅同样安全（浏览器没有这个键）', () => {
    const off = onBackPressed(() => {})
    expect(() => off()).not.toThrow()
  })

  it('鸿蒙：退出走自己的桥，不走 Capacitor', async () => {
    const calls: Array<{ plugin: string; method: string }> = []
    vi.stubGlobal('__ghxHarmony', { native: true })
    vi.stubGlobal('__ghxNative', {
      native: true,
      call: (id: number, plugin: string, method: string) => {
        calls.push({ plugin, method })
        ;(globalThis as { __ghxHarmonyResult?: (i: number, o: boolean, p: string) => void }).__ghxHarmonyResult?.(
          id,
          true,
          'null',
        )
      },
    })
    await exitApp()
    expect(calls).toEqual([{ plugin: 'app', method: 'exit' }])
  })

  it('鸿蒙：写剪贴板走 clipboard.write 桥', async () => {
    const calls: Array<{ plugin: string; method: string; args: string }> = []
    vi.stubGlobal('__ghxHarmony', { native: true })
    vi.stubGlobal('__ghxNative', {
      native: true,
      call: (id: number, plugin: string, method: string, argsJson: string) => {
        calls.push({ plugin, method, args: argsJson })
        ;(globalThis as { __ghxHarmonyResult?: (i: number, o: boolean, p: string) => void }).__ghxHarmonyResult?.(
          id,
          true,
          'null',
        )
      },
    })
    const write = clipboardNativeWriter()
    expect(write).toBeTypeOf('function')
    await write?.('hello')
    expect(calls).toEqual([{ plugin: 'clipboard', method: 'write', args: '{"text":"hello"}' }])
    // 鸿蒙没有读剪贴板的桥，读必须仍然算不支持
    await expect(readClipboardText()).rejects.toThrow('读剪贴板')
  })

  it('鸿蒙：系统返回键转给 onBackPressed 的订阅者，取消后不再触发', () => {
    vi.stubGlobal('__ghxHarmony', { native: true })
    vi.stubGlobal('__ghxNative', { native: true, call: () => {} })
    const hits: number[] = []
    const off = onBackPressed(() => hits.push(1))
    ;(globalThis as { __ghxHarmonyBack?: () => void }).__ghxHarmonyBack?.()
    expect(hits).toHaveLength(1)
    off()
    ;(globalThis as { __ghxHarmonyBack?: () => void }).__ghxHarmonyBack?.()
    expect(hits).toHaveLength(1)
  })

  it('安卓注入后按手机壳判定（全局 Capacitor 优先于模块单例）', () => {
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    })
    expect(shellKind()).toBe('android')
    expect(can('nativeDownload')).toBe(true)
    expect(can('apkInstall')).toBe(true)
  })
})
