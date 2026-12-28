import { describe, expect, it } from 'vitest'
import {
  AI_ACTIONS,
  AI_ACTION_IDS,
  AiActionError,
  aiActionSpec,
  digestRepo,
  inputPreview,
  runAiAction,
  validateFields,
} from '../ai-actions'

/**
 * R12 的框架要锁住三件事：枚举是封闭的、进出都校验、审计留痕。
 *
 * 尤其注意「不做类型转换」与「不悄悄截断」——它们让草案看起来更"健壮"，
 * 却让用户确认过的内容与实际内容不一致。这类改动必须在这里判红。
 */

const OK_INPUT = {
  fullName: 'zjkl0330/ghx',
  description: '安卓与 Windows 客户端',
  topics: ['android', 'github'],
  language: 'TypeScript',
  languages: [{ name: 'TypeScript', pct: 78.2 }],
  stars: 42,
  forks: 3,
  archived: false,
  fork: false,
  pushedAt: '2026-12-20T10:00:00Z',
}

const NOW = Date.parse('2026-12-28T00:00:00Z')

describe('封闭枚举', () => {
  it('每个 id 都在 AI_ACTIONS 里有完整定义，反过来也一样', () => {
    expect(Object.keys(AI_ACTIONS).sort()).toEqual([...AI_ACTION_IDS].sort())
    for (const id of AI_ACTION_IDS) {
      const spec = AI_ACTIONS[id]
      expect(spec.id).toBe(id)
      expect(spec.label.length).toBeGreaterThan(0)
      expect(Object.keys(spec.input).length).toBeGreaterThan(0)
      expect(Object.keys(spec.output).length).toBeGreaterThan(0)
    }
  })

  it('全部是只读动作 —— 这条红线不能因为新增动作被破', () => {
    for (const id of AI_ACTION_IDS) expect(AI_ACTIONS[id].readOnly).toBe(true)
  })

  it('没登记的 id 直接拒绝，不会「猜一个动作」出来', () => {
    expect(() => aiActionSpec('delete-repo')).toThrow(/未登记的 AI 动作/)
    expect(() => aiActionSpec('')).toThrow(AiActionError)
  })
})

describe('schema 校验', () => {
  const schema = AI_ACTIONS['repo-digest'].input

  it('合格输入原样通过', () => {
    const r = validateFields(schema, OK_INPUT)
    expect(r.ok).toBe(true)
  })

  it('缺必填字段要报出来', () => {
    const r = validateFields(schema, { stars: 1 })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues.map((i) => i.field)).toEqual(['fullName'])
  })

  it('可选字段缺失不算错（拿不到语言占比是正常情况）', () => {
    expect(validateFields(schema, { fullName: 'a/b' }).ok).toBe(true)
  })

  it('不做类型转换：数字写成字符串就是错', () => {
    const r = validateFields(schema, { ...OK_INPUT, stars: '42' })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0].message).toBe('应为数字')
  })

  it('超长不悄悄截断，而是判错', () => {
    const r = validateFields(schema, { ...OK_INPUT, description: 'x'.repeat(501) })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues[0].message).toContain('500')
  })

  it('数组越项数、混进非文本项都算错', () => {
    expect(validateFields(schema, { ...OK_INPUT, topics: Array.from({ length: 21 }, (_, i) => `t${i}`) }).ok).toBe(false)
    expect(validateFields(schema, { ...OK_INPUT, topics: ['ok', 3] }).ok).toBe(false)
  })

  it('语言占比逐项校验：名称空、占比越界都挡掉', () => {
    expect(validateFields(schema, { ...OK_INPUT, languages: [{ name: '', pct: 10 }] }).ok).toBe(false)
    expect(validateFields(schema, { ...OK_INPUT, languages: [{ name: 'Go', pct: 120 }] }).ok).toBe(false)
    expect(validateFields(schema, { ...OK_INPUT, languages: [{ name: 'Go', pct: -1 }] }).ok).toBe(false)
    expect(validateFields(schema, { ...OK_INPUT, languages: [{ name: 'Go' }] }).ok).toBe(false)
  })

  it('一次把所有问题都收集回来，不是改一条报一条', () => {
    const r = validateFields(schema, { fullName: 1, stars: 'x', archived: 'no' })
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.issues).toHaveLength(3)
  })
})

describe('本地草案', () => {
  it('同样输入同样时间，结果完全一致', () => {
    const a = digestRepo(OK_INPUT, NOW)
    const b = digestRepo(OK_INPUT, NOW)
    expect(a).toEqual(b)
  })

  it('按字段说事实：简介、语言占比、体量、推送时间', () => {
    const d = digestRepo(OK_INPUT, NOW)
    expect(d.title).toBe('zjkl0330/ghx 速览')
    expect(d.facts).toContain('安卓与 Windows 客户端')
    expect(d.facts.some((f) => f.includes('TypeScript 占 78.2%'))).toBe(true)
    expect(d.facts.some((f) => f.includes('42 star') && f.includes('3 fork'))).toBe(true)
    expect(d.facts.some((f) => f.includes('7 天前'))).toBe(true)
  })

  it('没简介也没话题：两条缺口都写出来', () => {
    const d = digestRepo({ fullName: 'a/b' }, NOW)
    expect(d.facts).toContain('仓库没有写简介')
    expect(d.gaps.some((g) => g.includes('缺简介'))).toBe(true)
    expect(d.gaps.some((g) => g.includes('没有话题'))).toBe(true)
  })

  it('归档与复刻各有一句状态说明', () => {
    const d = digestRepo({ ...OK_INPUT, archived: true, fork: true }, NOW)
    expect(d.facts.some((f) => f.startsWith('已归档'))).toBe(true)
    expect(d.facts.some((f) => f.includes('复刻仓库'))).toBe(true)
    expect(d.gaps.some((g) => g.includes('归档'))).toBe(true)
  })

  it('拿不到的字段不编数字（列表接口没有 issue 数，就不写这一项）', () => {
    const d = digestRepo({ ...OK_INPUT }, NOW)
    expect(d.facts.join('')).not.toContain('未关闭 issue')
  })

  it('时间解析不了就不硬编一句', () => {
    const d = digestRepo({ ...OK_INPUT, pushedAt: '不是时间' }, NOW)
    expect(d.facts.some((f) => f.includes('推送'))).toBe(false)
  })

  it('草案本身要过得了 output 字段表（模板与约定没脱节）', () => {
    const spec = AI_ACTIONS['repo-digest']
    const d = digestRepo({ ...OK_INPUT, topics: ['a', 'b', 'c', 'd', 'e', 'f'] }, NOW)
    expect(validateFields(spec.output, d).ok).toBe(true)
  })
})

describe('执行闭环', () => {
  it('正常走完：给草案与一条审计行', () => {
    const r = runAiAction('repo-digest', OK_INPUT, NOW)
    expect(r.actionId).toBe('repo-digest')
    expect(r.output.title).toContain('ghx')
    expect(r.audit).toEqual({
      target: 'zjkl0330/ghx',
      text: '仓库速览 · 本地草案（未接模型）',
    })
  })

  it('输入不合规时抛带明细的错，不产出半份草案', () => {
    let err: unknown
    try {
      runAiAction('repo-digest', { fullName: 'a/b', stars: '很多' }, NOW)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(AiActionError)
    expect((err as AiActionError).issues.map((i) => i.field)).toEqual(['stars'])
    expect((err as Error).message).toContain('仓库速览')
  })

  it('非法 id 在执行层同样被挡', () => {
    expect(() => runAiAction('repo-delete' as never, OK_INPUT, NOW)).toThrow(/未登记/)
  })

  it('审计文案必须写明「本地草案」，别让人以为真跑了模型', () => {
    const r = runAiAction('repo-digest', OK_INPUT, NOW)
    expect(r.audit.text).toContain('未接模型')
  })
})

describe('确认面板的字段预览', () => {
  it('只列真的带了的字段，按字段表顺序', () => {
    const rows = inputPreview('repo-digest', { fullName: 'a/b', stars: 1 })
    expect(rows.map((r) => r.label)).toEqual(['仓库', 'Star'])
    expect(rows[1].value).toBe('1')
  })

  it('布尔翻成人话、数组拼成一行、超长截断', () => {
    const rows = inputPreview('repo-digest', {
      fullName: 'a/b',
      archived: true,
      fork: false,
      languages: [{ name: 'Go', pct: 60 }, { name: 'C', pct: 40 }],
      description: 'x'.repeat(80),
    })
    const byLabel = Object.fromEntries(rows.map((r) => [r.label, r.value]))
    expect(byLabel['归档']).toBe('是')
    expect(byLabel['复刻']).toBe('否')
    expect(byLabel['语言占比']).toBe('Go 60% · C 40%')
    expect(byLabel['简介'].endsWith('…')).toBe(true)
  })
})
