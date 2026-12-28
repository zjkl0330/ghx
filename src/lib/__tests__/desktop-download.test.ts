import { afterEach, describe, expect, it } from 'vitest'
import {
  cancelDesktopDownload,
  desktopDownload,
  desktopDownloadAvailable,
} from '../desktop-download'

/**
 * 桌面通道默认是关的：这里测的是「探测与转发」本身，
 * 重点在于**没有 ghxDesktop 时不能假装能用** —— 上层据此决定交不交给浏览器。
 */
afterEach(() => {
  delete (globalThis as { ghxDesktop?: unknown }).ghxDesktop
})

describe('桌面下载通道（未启用）', () => {
  it('没有 ghxDesktop 时判定为不可用', () => {
    expect(desktopDownloadAvailable()).toBe(false)
  })

  it('有 ghxDesktop 但没有 download 时仍不可用（旧壳）', () => {
    ;(globalThis as { ghxDesktop?: unknown }).ghxDesktop = { desktop: true }
    expect(desktopDownloadAvailable()).toBe(false)
  })

  it('不可用时下载直接报错，不静默成功', async () => {
    await expect(desktopDownload({ url: 'https://x/a.apk', fileName: 'a.apk' })).rejects.toThrow(/不支持/)
    expect(await cancelDesktopDownload('/tmp/a')).toBe(false)
  })

  it('可用时把参数原样转给主进程，并在结束后退订进度', async () => {
    const calls: unknown[] = []
    let offed = 0
    ;(globalThis as { ghxDesktop?: unknown }).ghxDesktop = {
      download: async (req: unknown) => {
        calls.push(req)
        return { path: '/downloads/ghx/a.apk', bytes: 10, ms: 5 }
      },
      cancelDownload: async () => ({ cancelled: true }),
      onDownloadProgress: () => () => {
        offed += 1
      },
    }
    const seen: number[] = []
    const r = await desktopDownload({
      url: 'https://x/a.apk',
      fileName: 'a.apk',
      headers: { Authorization: 'token t' },
      onProgress: (p) => seen.push(p.bytes),
    })
    expect(r.path).toBe('/downloads/ghx/a.apk')
    expect(calls[0]).toEqual({
      url: 'https://x/a.apk',
      fileName: 'a.apk',
      headers: { Authorization: 'token t' },
    })
    expect(offed).toBe(1)
    expect(await cancelDesktopDownload('/downloads/ghx/a.apk')).toBe(true)
  })

  it('下载抛错时也要退订，不能把监听留在主进程里', async () => {
    let offed = 0
    ;(globalThis as { ghxDesktop?: unknown }).ghxDesktop = {
      download: async () => {
        throw new Error('HTTP 404')
      },
      cancelDownload: async () => ({ cancelled: false }),
      onDownloadProgress: () => () => {
        offed += 1
      },
    }
    await expect(
      desktopDownload({ url: 'https://x/a.apk', fileName: 'a.apk', onProgress: () => undefined }),
    ).rejects.toThrow(/404/)
    expect(offed).toBe(1)
  })
})
