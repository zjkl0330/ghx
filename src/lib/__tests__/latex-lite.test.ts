import { describe, expect, it } from 'vitest'
import { escapeMath, latexToHtml, looksLikeMath, splitMath } from '../latex-lite'

describe('公式外壳', () => {
  it('拆出行内与块级', () => {
    expect(splitMath('$x$')).toEqual({ body: 'x', display: false })
    expect(splitMath('$$x$$')).toEqual({ body: 'x', display: true })
    expect(splitMath('\\(x\\)')).toEqual({ body: 'x', display: false })
    expect(splitMath('\\[x\\]')).toEqual({ body: 'x', display: true })
  })

  it('空串返回 null', () => {
    expect(splitMath('   ')).toBeNull()
  })

  it('looksLikeMath 只认带外壳的', () => {
    expect(looksLikeMath('$$a$$')).toBe(true)
    expect(looksLikeMath('$a$')).toBe(false)
    expect(looksLikeMath('普通文字')).toBe(false)
  })
})

describe('公式渲染', () => {
  it('分式', () => {
    const html = latexToHtml('$\\frac{a}{b}$')
    expect(html).toContain('tex-frac')
    expect(html).toContain('a')
    expect(html).toContain('b')
  })

  it('上标下标', () => {
    expect(latexToHtml('$x^2$')).toContain('<sup>2</sup>')
    expect(latexToHtml('$a_1$')).toContain('<sub>1</sub>')
  })

  it('根号与可选次数', () => {
    expect(latexToHtml('$\\sqrt{x}$')).toContain('tex-sqrt')
    expect(latexToHtml('$\\sqrt[3]{x}$')).toContain('<sup>3</sup>')
  })

  it('希腊字母与运算符', () => {
    expect(latexToHtml('$\\alpha \\times \\beta$')).toContain('α × β')
  })

  it('块级带上 tex-display', () => {
    expect(latexToHtml('$$a+b$$')).toContain('tex-display')
  })

  it('text 保留原文并转义尖括号', () => {
    expect(latexToHtml('$\\text{a<b}$')).toContain('a&lt;b')
  })

  it('不支持的环境返回 null 让调用方回退', () => {
    expect(latexToHtml('$\\begin{matrix}a&b\\end{matrix}$')).toBeNull()
  })

  it('括号不配对返回 null', () => {
    expect(latexToHtml('$\\frac{a}{b$')).toBeNull()
  })

  it('空串返回 null', () => {
    expect(latexToHtml('$ $')).toBeNull()
  })

  it('escapeMath 转义五个字符', () => {
    expect(escapeMath('<&>"\'')).toBe('&lt;&amp;&gt;&quot;&#39;')
  })
})
