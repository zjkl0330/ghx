/**
 * 轻量 LaTeX 子集渲染：把行内公式拆成自包含、无脚本的 HTML 片段。
 *
 * 不引 KaTeX / MathJax（体积按百 KB 计，首屏预算已经紧）。只覆盖 README
 * 与 Issue 里常见的写法：上下标、分式、根号、希腊字母、常用运算符、\text。
 * 遇到不认识的命令（矩阵、对齐环境等）返回 null，调用方保留代码块原样。
 *
 * 输出里的所有文字都经过 escapeXml，不把用户文案当 HTML 注入。
 */

const GREEK: Record<string, string> = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', zeta: 'ζ',
  eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν',
  xi: 'ξ', omicron: 'ο', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', upsilon: 'υ',
  phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ',
  Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
}

const SYMBOLS: Record<string, string> = {
  times: '×', div: '÷', pm: '±', mp: '∓', cdot: '·', le: '≤', leq: '≤',
  ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', equiv: '≡', sim: '∼',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', infty: '∞',
  sum: '∑', prod: '∏', int: '∫', partial: '∂', nabla: '∇', in: '∈', notin: '∉',
  subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', forall: '∀', exists: '∃',
  cdots: '⋯', ldots: '…', dots: '…', langle: '⟨', rangle: '⟩',
  lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉', '\\|': '‖',
}

export function escapeMath(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  )
}

/** 剥掉 `$…$` / `$$…$$` / `\(…\)` / `\[…\]` 这层外壳，返回公式本体与是否独占一行 */
export function splitMath(src: string): { body: string; display: boolean } | null {
  const t = (src ?? '').trim()
  if (!t) return null
  let m = /^\$\$([\s\S]+)\$\$$/.exec(t)
  if (m) return { body: m[1].trim(), display: true }
  m = /^\\\[([\s\S]+)\\\]$/.exec(t)
  if (m) return { body: m[1].trim(), display: true }
  m = /^\\\(([\s\S]+)\\\)$/.exec(t)
  if (m) return { body: m[1].trim(), display: false }
  m = /^\$([\s\S]+)\$$/.exec(t)
  if (m) return { body: m[1].trim(), display: false }
  return { body: t, display: false }
}

interface Cursor {
  s: string
  i: number
  bad: boolean
}

function skipSpace(c: Cursor): void {
  while (c.i < c.s.length && /\s/.test(c.s[c.i])) c.i += 1
}

/** 解析一个参数：`{…}` 分组，或单个原子（命令 / 一个字符） */
function parseArg(c: Cursor): string {
  skipSpace(c)
  if (c.i >= c.s.length) return ''
  if (c.s[c.i] === '{') {
    c.i += 1
    const inner = parseSeq(c, '}')
    if (c.s[c.i] === '}') c.i += 1
    else c.bad = true
    return inner
  }
  if (c.s[c.i] === '\\') return parseCommand(c)
  const ch = c.s[c.i]
  c.i += 1
  return escapeMath(ch)
}

/** 读取花括号内的原始文字（不解析其中的命令），供 \text 用 */
function readRawGroup(c: Cursor): string {
  skipSpace(c)
  if (c.s[c.i] !== '{') {
    // 退化：只取一个字符
    const ch = c.s[c.i] ?? ''
    if (ch) c.i += 1
    return ch
  }
  c.i += 1
  let depth = 1
  let out = ''
  while (c.i < c.s.length && depth > 0) {
    const ch = c.s[c.i]
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) {
        c.i += 1
        break
      }
    }
    if (depth > 0) out += ch
    c.i += 1
  }
  if (depth !== 0) c.bad = true
  return out
}

function parseCommand(c: Cursor): string {
  // 此时 c.s[c.i] === '\\'
  c.i += 1
  if (c.i >= c.s.length) return '\\'
  const ch = c.s[c.i]
  // 转义符号与间距命令
  if (!/[A-Za-z]/.test(ch)) {
    c.i += 1
    if (ch === '\\') return '<br/>'
    if (ch === ',' || ch === ';' || ch === ':' || ch === ' ' || ch === '!') return ' '
    if (ch === '{' || ch === '}' || ch === '$' || ch === '%' || ch === '_' || ch === '#') return escapeMath(ch)
    return escapeMath(ch)
  }
  let name = ''
  while (c.i < c.s.length && /[A-Za-z]/.test(c.s[c.i])) {
    name += c.s[c.i]
    c.i += 1
  }
  if (name === 'frac' || name === 'dfrac' || name === 'tfrac') {
    const num = parseArg(c)
    const den = parseArg(c)
    return `<span class="tex-frac"><span class="tex-num">${num}</span><span class="tex-den">${den}</span></span>`
  }
  if (name === 'sqrt') {
    skipSpace(c)
    let index = ''
    if (c.s[c.i] === '[') {
      c.i += 1
      let d = 1
      while (c.i < c.s.length && d > 0) {
        const x = c.s[c.i]
        if (x === '[') d += 1
        else if (x === ']') {
          d -= 1
          if (d === 0) { c.i += 1; break }
        }
        if (d > 0) index += x
        c.i += 1
      }
      if (d !== 0) c.bad = true
    }
    const body = parseArg(c)
    const idx = index ? `<sup>${parseInlineMath(index)}</sup>` : ''
    return `<span class="tex-sqrt">${idx}√<span class="tex-sqrt-body">${body}</span></span>`
  }
  if (name === 'text' || name === 'textrm' || name === 'mathrm' || name === 'textbf' || name === 'mathbf' || name === 'mathcal') {
    const raw = readRawGroup(c)
    if (name === 'textbf' || name === 'mathbf') return `<strong>${escapeMath(raw)}</strong>`
    return `<span class="tex-text">${escapeMath(raw)}</span>`
  }
  if (name === 'left' || name === 'right') {
    // 只取紧随的分隔符，`\left( ` 里的括号会在下一轮当普通字符处理
    skipSpace(c)
    return ''
  }
  if (name === 'begin' || name === 'end') {
    // 矩阵 / 对齐等环境不支持，整体回退成代码块
    c.bad = true
    return ''
  }
  if (GREEK[name]) return GREEK[name]
  if (SYMBOLS[name]) return SYMBOLS[name]
  // 不认识的命令：原样保留文字，不至于整段消失
  return escapeMath('\\' + name)
}

function parseSeq(c: Cursor, until?: string): string {
  let out = ''
  while (c.i < c.s.length) {
    const ch = c.s[c.i]
    if (until && ch === until) break
    if (ch === '}') break
    if (ch === '{') {
      c.i += 1
      const inner = parseSeq(c, '}')
      if (c.s[c.i] === '}') c.i += 1
      else c.bad = true
      out += inner
      continue
    }
    if (ch === '^' || ch === '_') {
      c.i += 1
      const arg = parseArg(c)
      out += ch === '^' ? `<sup>${arg}</sup>` : `<sub>${arg}</sub>`
      continue
    }
    if (ch === '\\') {
      out += parseCommand(c)
      continue
    }
    if (ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r') {
      c.i += 1
      // 折叠连续空白：LaTeX 源码里换行只是空格
      if (!out.endsWith(' ')) out += ' '
      continue
    }
    c.i += 1
    out += escapeMath(ch)
  }
  return out
}

function parseInlineMath(src: string): string {
  const c: Cursor = { s: src, i: 0, bad: false }
  const html = parseSeq(c)
  return c.bad ? escapeMath(src) : html
}

/**
 * 渲染公式为 HTML。空串或遇到不支持的环境返回 null，调用方保留原代码块。
 */
export function latexToHtml(src: string): string | null {
  const split = splitMath(src)
  if (!split || !split.body) return null
  const c: Cursor = { s: split.body, i: 0, bad: false }
  const inner = parseSeq(c)
  if (c.bad) return null
  // 收尾：还有没吃掉的 `}` 说明括号不配对
  if (c.i < c.s.length && c.s[c.i] === '}') return null
  return `<span class="tex${split.display ? ' tex-display' : ''}">${inner.trim()}</span>`
}

/** 行内 `$…$` 的快速判定：调用方只对看起来像公式的片段调 latexToHtml */
export function looksLikeMath(src: string): boolean {
  const t = (src ?? '').trim()
  if (!t) return false
  return /^\$\$[\s\S]+\$\$$/.test(t) || /^\\\[[\s\S]+\\\]$/.test(t) || /^\\\([\s\S]+\\\)$/.test(t)
}
