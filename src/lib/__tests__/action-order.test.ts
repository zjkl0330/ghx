import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ACTION_ORDER,
  DETAIL_ACTIONS,
  moveAction,
  normalizeActionHidden,
  normalizeActionOrder,
  parseActionHidden,
  parseActionOrder,
  serializeActionOrder,
  toggleActionHidden,
} from '../action-order'

describe('操作顺序解析', () => {
  it('没有存过就用默认顺序', () => {
    expect(parseActionOrder(null)).toEqual(DEFAULT_ACTION_ORDER)
    expect(parseActionOrder('')).toEqual(DEFAULT_ACTION_ORDER)
    expect(parseActionOrder('不是 JSON')).toEqual(DEFAULT_ACTION_ORDER)
  })

  it('未知 id 丢掉、重复的只留一次、缺的补在末尾', () => {
    const got = normalizeActionOrder(['zip', 'star', 'zip', '不存在的操作'])
    expect(got.slice(0, 2)).toEqual(['zip', 'star'])
    // 一个不少，且没重复
    expect(got).toHaveLength(DETAIL_ACTIONS.length)
    expect(new Set(got).size).toBe(DETAIL_ACTIONS.length)
    expect(got).toContain('delete')
  })

  it('不是数组时整份退回默认，不崩', () => {
    expect(normalizeActionOrder({ a: 1 })).toEqual(DEFAULT_ACTION_ORDER)
    expect(normalizeActionOrder('zip')).toEqual(DEFAULT_ACTION_ORDER)
  })

  it('序列化再读回保持用户顺序', () => {
    const custom = normalizeActionOrder(['zip', 'star', 'delete'])
    expect(parseActionOrder(serializeActionOrder(custom))).toEqual(custom)
  })
})

describe('上下移动', () => {
  it('上移一格', () => {
    const order = normalizeActionOrder(['star', 'edit', 'archive'])
    expect(moveAction(order, 'edit', -1).slice(0, 3)).toEqual(['edit', 'star', 'archive'])
  })

  it('下移一格', () => {
    const order = normalizeActionOrder(['star', 'edit', 'archive'])
    expect(moveAction(order, 'edit', 1).slice(0, 3)).toEqual(['star', 'archive', 'edit'])
  })

  it('到顶再上移、到底再下移都原样返回', () => {
    const order = normalizeActionOrder(['star', 'edit'])
    expect(moveAction(order, 'star', -1)).toBe(order)
    expect(moveAction(order, 'delete', 1)).toBe(order)
  })

  it('id 不存在时原样返回', () => {
    const order = [...DEFAULT_ACTION_ORDER]
    expect(moveAction(order, '不存在的操作' as never, 1)).toBe(order)
  })
})

describe('动作表与渲染侧必须一一对上', () => {
  const sheet = readFileSync(resolvePath(__dirname, '../../ui/RepoDetailSheet.tsx'), 'utf8')

  it('每个动作 id 在面板里都有实现（缺了排序态会显示「当前仓库不可用」）', () => {
    const missing = DETAIL_ACTIONS.filter(
      (id) => !new RegExp(`acts\\.${id}\\s*=|acts\\['${id}'\\]\\s*=`).test(sheet),
    )
    expect(missing).toEqual([])
  })

  it('每个动作 id 都有排序面板用的名字与图标', () => {
    const meta = /const ACTION_META[^{]*\{([\s\S]*?)\n\}/.exec(sheet)
    expect(meta).not.toBe(null)
    const body = meta![1]
    const missing = DETAIL_ACTIONS.filter(
      (id) => !new RegExp(`(?:'${id}'|\\b${id})\\s*:\\s*\\{`).test(body),
    )
    expect(missing).toEqual([])
  })

  it('有「提交历史」这项，且真的接到了路由', () => {
    expect(DETAIL_ACTIONS).toContain('history')
    expect(new RegExp('acts\\.history\\s*=').test(sheet)).toBe(true)
    expect(sheet).toContain('p.onOpenHistory()')
  })

  it('排序面板的「全部 N 项」说的是实数', () => {
    const m = /列出全部 (\d+) 项/.exec(sheet)
    expect(m, '注释里没写项数了').not.toBe(null)
    expect(Number(m![1])).toBe(DETAIL_ACTIONS.length)
  })
})

describe('隐藏操作', () => {
  it('没存过就是「一个都没藏」', () => {
    expect(parseActionHidden(null)).toEqual([])
    expect(parseActionHidden('')).toEqual([])
    expect(parseActionHidden('不是 JSON')).toEqual([])
  })

  it('未知 id 丢掉、重复的只留一次', () => {
    expect(normalizeActionHidden(['zip', 'star', 'zip', '不存在的操作'])).toEqual(['zip', 'star'])
  })

  it('不是数组时返回空 —— 一个拼错的 id 不能把某行凭空藏掉', () => {
    expect(normalizeActionHidden({ zip: true })).toEqual([])
    expect(normalizeActionHidden('zip')).toEqual([])
  })

  it('切换是双向的，且不动原数组', () => {
    const a = toggleActionHidden([], 'zip')
    expect(a).toEqual(['zip'])
    expect(toggleActionHidden(a, 'star')).toEqual(['zip', 'star'])
    expect(toggleActionHidden(a, 'zip')).toEqual([])
    // 原数组没被就地改
    expect(a).toEqual(['zip'])
  })

  it('删仓库这项也能藏 —— 藏起来只是不显示，权限与二次确认都不变', () => {
    expect(toggleActionHidden([], 'delete')).toEqual(['delete'])
  })

  it('顺序与隐藏互不影响：恢复默认顺序不会顺手全显示', () => {
    // 两条偏好分两个 key 存，恢复默认只写 order
    expect(DEFAULT_ACTION_ORDER).not.toContain('__hidden__')
    const src = readFileSync(resolvePath(__dirname, '../action-order.ts'), 'utf8')
    expect(src).toContain("ACTION_ORDER_KEY = 'ghx.repo.actionorder'")
    expect(src).toContain("ACTION_HIDDEN_KEY = 'ghx.repo.actionhidden'")
  })
})

describe('外链出口：浏览器打开必须走加速站，不能写死 github.com', () => {
  const sheet = readFileSync(resolvePath(__dirname, '../../ui/RepoDetailSheet.tsx'), 'utf8')
  const body = /acts\.browser = action\(([\s\S]*?)\n  \)/.exec(sheet)?.[1] ?? ''

  it('「在浏览器打开」存在', () => {
    expect(body).not.toBe('')
  })

  it('用的是 repoPageUrl(mirror)，不是官方地址拼串', () => {
    // 打不开 github.com 是这批用户的前提；写成 `https://github.com/...`
    // 等于把按钮做成摆设，而且不会报错，只会白屏
    expect(body).toContain('repoPageUrl(')
    expect(body).toContain('p.mirror')
    expect(body).not.toMatch(/`https:\/\/github\.com\/\$\{/)
  })

  it('「在 GitHub App 中打开」保留 —— 装了 App 的人走这条路更顺', () => {
    expect(sheet).toContain("acts['github-app']")
  })
})
