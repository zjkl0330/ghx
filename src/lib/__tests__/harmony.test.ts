import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetHarmonyForTest, callHarmony, harmonyHost, onHarmonyBack } from '../harmony'

type Host = { native: true; call: (id: number, plugin: string, method: string, args: string) => void }

/** 记录调用、手动回结果的假原生对象 */
function fakeHost() {
  const calls: { id: number; plugin: string; method: string; args: unknown }[] = []
  const host: Host = {
    native: true,
    call: (id, plugin, method, argsJson) => {
      calls.push({ id, plugin, method, args: JSON.parse(argsJson) })
    },
  }
  return { host, calls }
}

const result = (id: number, ok: boolean, payload: unknown) => {
  const fn = (globalThis as { __ghxHarmonyResult?: (i: number, o: boolean, p: string) => void })
    .__ghxHarmonyResult
  if (!fn) throw new Error('回调没装上')
  fn(id, ok, typeof payload === 'string' ? payload : JSON.stringify(payload))
}

beforeEach(() => {
  __resetHarmonyForTest()
})

afterEach(() => {
  vi.unstubAllGlobals()
  __resetHarmonyForTest()
})

describe('桥的基本协议', () => {
  it('不在鸿蒙壳里：reject，而不是假装成功', async () => {
    expect(harmonyHost()).toBeNull()
    await expect(callHarmony('browser', 'open', { url: 'x' })).rejects.toThrow('不在鸿蒙壳里')
  })

  it('调用带 id / plugin / method / 参数', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    void callHarmony('browser', 'open', { url: 'https://github.com' })
    expect(calls).toEqual([
      { id: 1, plugin: 'browser', method: 'open', args: { url: 'https://github.com' } },
    ])
  })

  it('成功回结果', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    const p = callHarmony<{ opened: boolean }>('browser', 'open', { url: 'u' })
    result(calls[0].id, true, { opened: true })
    await expect(p).resolves.toEqual({ opened: true })
  })

  it('失败带原生给的 message', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    const p = callHarmony('clipboard', 'write', { text: 'x' })
    result(calls[0].id, false, { message: '剪贴板不可用' })
    await expect(p).rejects.toThrow('剪贴板不可用')
  })

  it('原生回了一段纯文本：照样当错误信息用', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    const p = callHarmony('browser', 'open', {})
    result(calls[0].id, false, 'startAbility failed')
    await expect(p).rejects.toThrow('startAbility failed')
  })

  it('并发调用 id 不重复，各回各的', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    const a = callHarmony<string>('clipboard', 'write', { text: 'a' })
    const b = callHarmony<string>('clipboard', 'write', { text: 'b' })
    expect(calls[0].id).not.toBe(calls[1].id)
    result(calls[1].id, true, 'B')
    result(calls[0].id, true, 'A')
    await expect(a).resolves.toBe('A')
    await expect(b).resolves.toBe('B')
  })

  it('迟到的结果不会污染下一次调用', async () => {
    const { host, calls } = fakeHost()
    vi.stubGlobal('__ghxNative', host)
    const first = callHarmony<string>('app', 'exit', {}, 10)
    await expect(first).rejects.toThrow('没有回应')
    // 超时之后原生才回来
    result(calls[0].id, true, 'late')
    const second = callHarmony<string>('app', 'exit', {})
    result(calls[1].id, true, 'fresh')
    await expect(second).resolves.toBe('fresh')
  })

  it('同步抛错时不会留下悬空的 pending', async () => {
    vi.stubGlobal('__ghxNative', {
      native: true,
      call: () => {
        throw new Error('对象被回收')
      },
    })
    await expect(callHarmony('app', 'exit')).rejects.toThrow('对象被回收')
  })
})

describe('系统返回键', () => {
  it('原生调 __ghxHarmonyBack，前端收到', () => {
    vi.stubGlobal('__ghxNative', { native: true, call: () => {} })
    const hit = vi.fn()
    const off = onHarmonyBack(hit)
    ;(globalThis as { __ghxHarmonyBack?: () => void }).__ghxHarmonyBack?.()
    expect(hit).toHaveBeenCalledTimes(1)
    off()
    ;(globalThis as { __ghxHarmonyBack?: () => void }).__ghxHarmonyBack?.()
    expect(hit).toHaveBeenCalledTimes(1)
  })

  it('多个订阅者都收到', () => {
    vi.stubGlobal('__ghxNative', { native: true, call: () => {} })
    const a = vi.fn()
    const b = vi.fn()
    onHarmonyBack(a)
    onHarmonyBack(b)
    ;(globalThis as { __ghxHarmonyBack?: () => void }).__ghxHarmonyBack?.()
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(1)
  })
})
