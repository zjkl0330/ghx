import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  THEME_PACK_KEY,
  applyStoredThemePack,
  applyThemePack,
  clearThemePack,
  loadThemePack,
  parseThemePack,
  readStoredPack,
  storePack,
  THEME_PRESETS,
} from '../theme-pack'

/**
 * 主题是一段「能改界面外观的外部数据」，所以校验比功能本身重要：
 * 一条 `url()` 能让页面去请求任意地址，一个 `}` 能把后面所有样式顶掉。
 * 这里的用例就是这条线。
 */
/**
 * 测试跑在 node 环境，没有真的 localStorage。装一个内存版：
 * 这里要验的是「校验收紧之后再落盘」的逻辑，不是浏览器实现。
 */
const mem = new Map<string, string>()
beforeEach(() => {
  mem.clear()
  ;(globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, v),
    removeItem: (k: string) => void mem.delete(k),
  }
})

afterEach(() => {
  globalThis.localStorage?.removeItem(THEME_PACK_KEY)
})

describe('主题校验', () => {
  it('只认白名单变量，多余的键直接忽略', () => {
    const r = parseThemePack({ name: '深夜', vars: { '--bg': '#111111', '--evil': 'red' } })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.pack.vars).toEqual({ '--bg': '#111111' })
  })

  it('rgb / hsl / 井号色都接受', () => {
    for (const v of ['#fff', '#11223344', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)', 'hsl(210 40% 20%)']) {
      expect(parseThemePack({ name: 't', vars: { '--bg': v } }).ok).toBe(true)
    }
  })

  it('url() / var() / 大括号 / expression 一律判废', () => {
    for (const v of [
      'url(https://evil/x.png)',
      'var(--x)',
      '#fff; } body { display:none',
      'expression(alert(1))',
      'red',
    ]) {
      const r = parseThemePack({ name: 't', vars: { '--bg': v } })
      expect(r.ok).toBe(false)
    }
  })

  it('超长值、空名、没有 vars 都拒绝', () => {
    expect(parseThemePack({ name: 't', vars: { '--bg': '#'.padEnd(80, 'a') } }).ok).toBe(false)
    expect(parseThemePack({ name: '', vars: { '--bg': '#fff' } }).ok).toBe(false)
    expect(parseThemePack({ name: 't' }).ok).toBe(false)
    expect(parseThemePack({ name: 't', vars: {} }).ok).toBe(false)
    expect(parseThemePack(null).ok).toBe(false)
  })

  it('不认识的结构（比如整段 CSS 字符串）不能被当成主题', () => {
    expect(parseThemePack(':root{--bg:#fff}').ok).toBe(false)
    expect(parseThemePack(['--bg', '#fff']).ok).toBe(false)
  })
})

describe('应用与恢复', () => {
  function fakeRoot() {
    const props = new Map<string, string>()
    return {
      props,
      el: {
        style: {
          setProperty: (k: string, v: string) => props.set(k, v),
          removeProperty: (k: string) => props.delete(k),
        },
        setAttribute: (k: string, v: string) => props.set(`@${k}`, v),
        removeAttribute: (k: string) => props.delete(`@${k}`),
      } as unknown as HTMLElement,
    }
  }

  it('应用只写白名单变量，并打上主题名标记', () => {
    const { el, props } = fakeRoot()
    applyThemePack({ name: '深夜', vars: { '--bg': '#111', '--accent-rgb': '0, 170, 255' } }, el)
    expect(props.get('--bg')).toBe('#111')
    expect(props.get('--accent-rgb')).toBe('0, 170, 255')
    expect(props.get('@data-themepack')).toBe('深夜')
  })

  it('恢复默认只清自己写过的变量', () => {
    const { el, props } = fakeRoot()
    props.set('--keep', 'x')
    applyThemePack({ name: 't', vars: { '--bg': '#111' } }, el)
    clearThemePack(el)
    expect(props.has('--bg')).toBe(false)
    expect(props.get('--keep')).toBe('x')
    expect(props.has('@data-themepack')).toBe(false)
  })

  it('单个变量写失败不影响其它变量', () => {
    const el = {
      style: {
        setProperty: (k: string) => {
          if (k === '--text') throw new Error('bad')
        },
        removeProperty: () => undefined,
      },
      setAttribute: () => undefined,
    } as unknown as HTMLElement
    expect(() => applyThemePack({ name: 't', vars: { '--text': '#fff', '--bg': '#000' } }, el)).not.toThrow()
  })
})

describe('持久化', () => {
  it('四套内置主题预设都能通过校验并覆盖真实 CSS 变量', () => {
    expect(THEME_PRESETS.map((p) => p.id)).toEqual(['catppuccin', 'dracula', 'nord', 'tokyo-night'])
    for (const p of THEME_PRESETS) {
      const parsed = parseThemePack(p)
      expect(parsed.ok, p.name).toBe(true)
      if (!parsed.ok) continue
      expect(parsed.pack.vars['--bg']).toBeTruthy()
      expect(parsed.pack.vars['--text']).toBeTruthy()
      expect(parsed.pack.vars['--accent-rgb']).toMatch(/^\d{1,3}, \d{1,3}, \d{1,3}$/)
    }
  })

  it('accent-rgb 拒绝越界值和非三元组', () => {
    for (const v of ['256, 0, 0', '1,2', 'rgb(1,2,3)', '1, 2, 3; }']) {
      expect(parseThemePack({ name: 't', vars: { '--accent-rgb': v } }).ok).toBe(false)
    }
    expect(parseThemePack({ name: 't', vars: { '--accent-rgb': '0, 128, 255' } }).ok).toBe(true)
  })

  it('存进去再读出来是同一份；坏数据读成 null', () => {
    storePack({ name: '深夜', vars: { '--bg': '#111' } })
    expect(readStoredPack()).toEqual({ name: '深夜', vars: { '--bg': '#111' } })

    globalThis.localStorage?.setItem(THEME_PACK_KEY, '{bad json')
    expect(readStoredPack()).toBeNull()

    globalThis.localStorage?.setItem(THEME_PACK_KEY, JSON.stringify({ name: 'x', vars: { '--bg': 'url(x)' } }))
    expect(readStoredPack()).toBeNull()
  })

  it('清空后启动不再覆盖', () => {
    storePack(null)
    const props = new Map<string, string>()
    const el = {
      style: {
        setProperty: (k: string, v: string) => props.set(k, v),
        removeProperty: (k: string) => props.delete(k),
      },
      setAttribute: () => undefined,
    } as unknown as HTMLElement
    applyStoredThemePack(el)
    expect(props.size).toBe(0)
  })
})

describe('从链接加载', () => {
  const okFetch = (body: unknown) => async () => ({
    ok: true,
    status: 200,
    json: async () => body,
  })

  it('正常拉到就校验通过', async () => {
    const r = await loadThemePack('https://raw.example.com/t.json', okFetch({ name: '海边', vars: { '--bg': '#0ff' } }))
    expect(r.ok).toBe(true)
  })

  it('只接受 http(s)，data: / file: / javascript: 一律拒绝', async () => {
    for (const u of ['file:///etc/passwd', 'data:application/json,{}', 'javascript:alert(1)', '']) {
      const r = await loadThemePack(u, okFetch({}))
      expect(r.ok).toBe(false)
    }
  })

  it('非 2xx 与非法 JSON 都给人话', async () => {
    const notFound = async () => ({ ok: false, status: 404, json: async () => ({}), text: async () => 'nope' })
    const r1 = await loadThemePack('https://x/t.json', notFound)
    expect(r1.ok === false && r1.error).toContain('404')

    const badJson = async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('Unexpected token < in JSON')
      },
    })
    const r2 = await loadThemePack('https://x/t.json', badJson)
    expect(r2.ok === false && r2.error).toContain('JSON')
  })
})
