/**
 * 自定义主题（CSS 变量包，⑪/④ 的基础版）。
 *
 * 原笔记里「主题商店 / 第三方 git 提供主题」的完整形态是：主题是一个包含
 * 样式与资源的包，从任意 git 仓库拉取。这里只做**最窄的一层**：
 *
 *   · 主题 = 一份 JSON，里面只有 CSS 变量的键值，没有 HTML、没有 JS；
 *   · 变量名必须在白名单里（不认识的键直接忽略）；
 *   · 值只允许颜色字面量（`#hex` / `rgb()` / `hsl()`），
 *     任何 `url(`、`var(`、`}`、`expression` 都会被判废；
 *   · 校验不通过就整包不用 —— 不做「能用的部分先用上」，
 *     那会让一份坏主题呈现出半好半坏的样子，用户分不清是谁的问题。
 *
 * 为什么不支持 JS 主题：主题一旦能执行代码，就能碰到令牌保险库。
 * 这条线不放开，除非过一遍完整的安全审查（原笔记第 ④ 条也这么要求）。
 */

/** 允许被覆盖的变量。只放「颜色」这一类，间距与字号不放 —— 改那个会真的弄坏布局 */
export const THEME_PACK_VARS = [
  '--bg',
  '--surface',
  '--surface-2',
  '--surface-3',
  '--bg-deep',
  '--line',
  '--text',
  '--text-2',
  '--text-dim',
  '--accent-rgb',
  '--accent-fg-rgb',
] as const

export type ThemePackVar = (typeof THEME_PACK_VARS)[number]

export type ThemePack = {
  name: string
  vars: Partial<Record<ThemePackVar, string>>
}

export const THEME_PACK_KEY = 'ghx.themepack.v1'

/** 单个值的最大长度：颜色字面量不会超过这个数 */
const VALUE_MAX = 64

/** 颜色白名单：井号色、rgb/rgba、hsl/hsla，且只允许数字与常见分隔符 */
const COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*[\d.,%\s/]+\s*\)|hsla?\(\s*[\d.,%\s/deg]+\s*\))$/

/** 强调色 RGB 列表（--accent-rgb / --accent-fg-rgb）：三个 0–255 整数 */
const RGB_TRIPLE = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/

function validVarValue(key: ThemePackVar, v: string): boolean {
  if (v.length === 0 || v.length > VALUE_MAX) return false
  if (key === '--accent-rgb' || key === '--accent-fg-rgb') {
    const m = RGB_TRIPLE.exec(v)
    if (!m) return false
    return [m[1], m[2], m[3]].every((n) => Number(n) <= 255)
  }
  return COLOR.test(v)
}

/** 内置主题预设（对应 Tentako 的编辑器色板），走同一套白名单与校验 */
export interface ThemePreset {
  id: string
  name: string
  vars: Partial<Record<ThemePackVar, string>>
}

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: 'catppuccin',
    name: 'Catppuccin',
    vars: {
      '--bg': '#1e1e2e',
      '--surface': '#313244',
      '--surface-2': '#45475a',
      '--surface-3': '#585b70',
      '--bg-deep': '#11111b',
      '--line': '#585b70',
      '--text': '#cdd6f4',
      '--text-2': '#bac2de',
      '--text-dim': '#a6adc8',
      '--accent-rgb': '137, 180, 250',
      '--accent-fg-rgb': '137, 180, 250',
    },
  },
  {
    id: 'dracula',
    name: 'Dracula',
    vars: {
      '--bg': '#282a36',
      '--surface': '#343746',
      '--surface-2': '#44475a',
      '--surface-3': '#565a6e',
      '--bg-deep': '#1e1f29',
      '--line': '#44475a',
      '--text': '#f8f8f2',
      '--text-2': '#e4e4ee',
      '--text-dim': '#bd93f9',
      '--accent-rgb': '189, 147, 249',
      '--accent-fg-rgb': '189, 147, 249',
    },
  },
  {
    id: 'nord',
    name: 'Nord',
    vars: {
      '--bg': '#2e3440',
      '--surface': '#3b4252',
      '--surface-2': '#434c5e',
      '--surface-3': '#4c566a',
      '--bg-deep': '#242933',
      '--line': '#4c566a',
      '--text': '#eceff4',
      '--text-2': '#d8dee9',
      '--text-dim': '#a9b4c7',
      '--accent-rgb': '136, 192, 208',
      '--accent-fg-rgb': '136, 192, 208',
    },
  },
  {
    id: 'tokyo-night',
    name: 'Tokyo Night',
    vars: {
      '--bg': '#1a1b26',
      '--surface': '#24283b',
      '--surface-2': '#2f3549',
      '--surface-3': '#3b4261',
      '--bg-deep': '#16161e',
      '--line': '#414868',
      '--text': '#c0caf5',
      '--text-2': '#a9b1d6',
      '--text-dim': '#9aa5ce',
      '--accent-rgb': '122, 162, 247',
      '--accent-fg-rgb': '122, 162, 247',
    },
  },
]

export type PackParse = { ok: true; pack: ThemePack } | { ok: false; error: string }

/**
 * 校验一份主题。
 *
 * 只认 `{ name, vars: { '--bg': '#111' } }` 这一种形状；别的形状
 * （比如直接把整段 CSS 塞进来）一律拒绝 —— 我们不做 CSS 解析器，
 * 解析错误就意味着注入。
 */
export function parseThemePack(raw: unknown): PackParse {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '主题文件不是一个对象' }
  const o = raw as { name?: unknown; vars?: unknown }
  const name = typeof o.name === 'string' ? o.name.trim() : ''
  if (name.length === 0 || name.length > 40) return { ok: false, error: '主题名缺失或过长' }

  const src = o.vars
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    return { ok: false, error: '主题里没有 vars' }
  }

  const vars: Partial<Record<ThemePackVar, string>> = {}
  for (const [key, value] of Object.entries(src as Record<string, unknown>)) {
    if (!(THEME_PACK_VARS as readonly string[]).includes(key)) continue
    if (typeof value !== 'string') return { ok: false, error: `${key} 的值不是文本` }
    const v = value.trim()
    if (!validVarValue(key as ThemePackVar, v)) return { ok: false, error: `${key} 的值不是合法颜色` }
    vars[key as ThemePackVar] = v
  }

  if (Object.keys(vars).length === 0) return { ok: false, error: '没有可用的颜色变量' }
  return { ok: true, pack: { name, vars } }
}

/** 应用：基底主题先算好，这里只做覆盖，变量名不在白名单的永远不会进来 */
export function applyThemePack(pack: ThemePack, root: HTMLElement | null = null): void {
  const el = root ?? (typeof document === 'undefined' ? null : document.documentElement)
  if (!el) return
  for (const [key, value] of Object.entries(pack.vars)) {
    if (typeof value !== 'string') continue
    try {
      el.style.setProperty(key, value)
    } catch {
      // 单个变量写不进去不该拖垮整页
    }
  }
  el.setAttribute('data-themepack', pack.name)
}

/** 恢复默认：只撤销本模块写过的那几个变量，别去动别人的内联样式 */
export function clearThemePack(root: HTMLElement | null = null): void {
  const el = root ?? (typeof document === 'undefined' ? null : document.documentElement)
  if (!el) return
  for (const key of THEME_PACK_VARS) {
    try {
      el.style.removeProperty(key)
    } catch {
      /* 忽略 */
    }
  }
  el.removeAttribute('data-themepack')
}

/* ---------------- 持久化 ---------------- */

export function readStoredPack(): ThemePack | null {
  try {
    const raw = globalThis.localStorage?.getItem(THEME_PACK_KEY)
    if (!raw) return null
    const parsed = parseThemePack(JSON.parse(raw))
    return parsed.ok ? parsed.pack : null
  } catch {
    return null
  }
}

export function storePack(pack: ThemePack | null): void {
  try {
    if (pack) globalThis.localStorage?.setItem(THEME_PACK_KEY, JSON.stringify(pack))
    else globalThis.localStorage?.removeItem(THEME_PACK_KEY)
  } catch {
    // 存储满了 / 被禁：主题照样能用在当前会话，只是下次启动忘掉
  }
}

/**
 * 启动时把已保存的主题盖上去。
 *
 * 由 `applyTheme` 在每次主题切换后调用 —— 基底变了，覆盖也要重新盖一次，
 * 否则用户切到浅色时自定义主题会「掉一半」。
 */
export function applyStoredThemePack(root: HTMLElement | null = null): void {
  const pack = readStoredPack()
  if (pack) applyThemePack(pack, root)
}

/* ---------------- 从链接拉取（第三方 git 的 raw 地址） ---------------- */

type FetchLike = (url: string) => Promise<{
  ok: boolean
  status: number
  headers?: { get?: (k: string) => string | null }
  json: () => Promise<unknown>
  text?: () => Promise<string>
}>

export type PackLoad = { ok: true; pack: ThemePack } | { ok: false; error: string }

/**
 * 从 http(s) 链接拉一份主题。
 *
 * 只接受 http(s)：`file://`、`data:`、`javascript:` 一律拒绝 —— 前两个能读到
 * 本机/内嵌内容，后者根本就是执行代码。第三方自建 git 的 raw 地址记得开 CORS。
 */
export async function loadThemePack(url: string, fetchImpl?: FetchLike): Promise<PackLoad> {
  const u = url.trim()
  if (!/^https?:\/\//i.test(u)) return { ok: false, error: '只支持 http(s) 链接' }
  const f = fetchImpl ?? (globalThis.fetch as unknown as FetchLike)
  if (typeof f !== 'function') return { ok: false, error: '当前环境不能联网' }

  try {
    const res = await f(u)
    if (!res.ok) {
      const body = typeof res.text === 'function' ? await res.text().catch(() => '') : ''
      const brief = body.replace(/\s+/g, ' ').slice(0, 80)
      return { ok: false, error: `下载失败（HTTP ${res.status}）${brief ? `：${brief}` : ''}` }
    }
    const raw = await res.json()
    const parsed = parseThemePack(raw)
    if (!parsed.ok) return parsed
    return parsed
  } catch (err) {
    const msg = (err as Error)?.message ?? ''
    if (/JSON|Unexpected token/i.test(msg)) return { ok: false, error: '主题不是合法的 JSON' }
    return { ok: false, error: msg.slice(0, 60) || '主题下载失败' }
  }
}
