import { describe, expect, it } from 'vitest'
import {
  EMOJI_SHORTCODES,
  SHORTCODE_MAX_LEN,
  lookupShortcode,
  normalizeShortcodeName,
  replaceShortcodes,
  replaceShortcodesOutsideCode,
  shortcodeNames,
} from '../emoji-shortcode'
import { inline, parseInline } from '../markdown'

describe('emoji 短码表', () => {
  it('查得到常用短码', () => {
    expect(lookupShortcode('smile')).toBe('😄')
    expect(lookupShortcode('+1')).toBe('👍')
    expect(lookupShortcode('rocket')).toBe('🚀')
  })

  it('大小写不敏感', () => {
    expect(lookupShortcode('SMILE')).toBe('😄')
    expect(lookupShortcode('Smile')).toBe('😄')
  })

  it('查不到返回 null', () => {
    expect(lookupShortcode('nope_xyz')).toBeNull()
    expect(lookupShortcode('')).toBeNull()
  })

  it('名字归一化去掉空白并转小写', () => {
    expect(normalizeShortcodeName('  Rocket ')).toBe('rocket')
  })

  it('名字列表已排序且与表等长', () => {
    const names = shortcodeNames()
    expect(names.length).toBe(Object.keys(EMOJI_SHORTCODES).length)
    expect(names).toEqual([...names].sort())
  })

  it('表内键全小写且值非空', () => {
    for (const [k, v] of Object.entries(EMOJI_SHORTCODES)) {
      expect(k).toBe(k.toLowerCase())
      expect(v.length).toBeGreaterThan(0)
      expect(k.length).toBeLessThanOrEqual(SHORTCODE_MAX_LEN)
    }
  })
})

describe('replaceShortcodes', () => {
  it('替换文本里的短码', () => {
    expect(replaceShortcodes('发布 :rocket: 成功')).toBe('发布 🚀 成功')
  })

  it('多个短码一次替换', () => {
    expect(replaceShortcodes(':tada: :star:')).toBe('🎉 ⭐')
  })

  it('未知短码原样保留', () => {
    expect(replaceShortcodes('a :nope_xyz: b')).toBe('a :nope_xyz: b')
  })

  it('时间戳不被替换', () => {
    expect(replaceShortcodes('12:30:45')).toBe('12:30:45')
  })

  it('紧贴单词字符时不替换', () => {
    expect(replaceShortcodes('foo:smile:bar')).toBe('foo:smile:bar')
  })

  it('空串与无冒号直接返回', () => {
    expect(replaceShortcodes('')).toBe('')
    expect(replaceShortcodes('没有短码')).toBe('没有短码')
  })
})

describe('replaceShortcodesOutsideCode', () => {
  it('行内代码里不替换', () => {
    expect(replaceShortcodesOutsideCode('`:smile:` 和 :smile:')).toBe('`:smile:` 和 😄')
  })

  it('未配对的反引号后半段保守不替换', () => {
    expect(replaceShortcodesOutsideCode(':smile: ` :rocket:')).toBe('😄 ` :rocket:')
  })
})

describe('markdown 接入短码', () => {
  it('inline 去标记时同步替换短码', () => {
    expect(inline('修好了 :bug:')).toBe('修好了 🐛')
  })

  it('行内代码里的短码保持原文', () => {
    const spans = parseInline('用 `:rocket:` 也行 :rocket:')
    expect(spans.find((s) => s.t === 'code')?.v).toBe(':rocket:')
    expect(spans.some((s) => s.t === 'text' && s.v.includes('🚀'))).toBe(true)
  })
})
