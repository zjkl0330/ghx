import { describe, expect, it } from 'vitest'
import { describeBranchUpdateError, planBranchUpdate } from '../branch-update'
import type { CompareResult } from '../types'

function cmp(status: CompareResult['status'], ahead_by: number, behind_by: number): CompareResult {
  return { status, ahead_by, behind_by, total_commits: ahead_by }
}

describe('planBranchUpdate', () => {
  it('完全相同 → identical，不允许执行', () => {
    const p = planBranchUpdate(cmp('identical', 0, 0), 'main', 'feature')
    expect(p.verdict).toBe('identical')
    expect(p.canApply).toBe(false)
    expect(p.text).toContain('无需更新')
  })

  it('来源领先且没有落后 → 可快进', () => {
    const p = planBranchUpdate(cmp('ahead', 3, 0), 'main', 'feature')
    expect(p.verdict).toBe('fast-forward')
    expect(p.canApply).toBe(true)
    expect(p.text).toContain('快进')
    expect(p.text).toContain('3')
  })

  it('来源落后 → 不倒退更新', () => {
    const p = planBranchUpdate(cmp('behind', 0, 2), 'main', 'feature')
    expect(p.verdict).toBe('behind')
    expect(p.canApply).toBe(false)
    expect(p.text).toContain('落后')
    expect(p.text).toContain('不会用旧分支覆盖')
  })

  it('分叉 → 给出合并或手动解决提示', () => {
    const p = planBranchUpdate(cmp('diverged', 2, 4), 'main', 'feature')
    expect(p.verdict).toBe('diverged')
    expect(p.canApply).toBe(false)
    expect(p.text).toContain('分叉')
    expect(p.text).toContain('合并')
    expect(p.text).toContain('手动')
  })

  it('ahead 且 behind 同时大于 0 也按分叉处理，不冒险快进', () => {
    const p = planBranchUpdate(cmp('ahead', 5, 1), 'main', 'feature')
    expect(p.verdict).toBe('diverged')
    expect(p.canApply).toBe(false)
  })

  it('状态字段异常但计数可靠时仍按计数判定', () => {
    const p = planBranchUpdate(cmp('diverged', 3, 0), 'main', 'feature')
    expect(p.verdict).toBe('fast-forward')
    expect(p.canApply).toBe(true)
  })
})

describe('describeBranchUpdateError', () => {
  it('受保护分支', () => {
    expect(describeBranchUpdateError('Cannot update protected branch')).toContain('受保护')
  })
  it('非快进', () => {
    expect(describeBranchUpdateError('Update is not a fast forward')).toContain('不能快进')
  })
  it('权限不足', () => {
    expect(describeBranchUpdateError('Resource not accessible by integration')).toContain('contents:write')
    expect(describeBranchUpdateError('Forbidden')).toContain('没有更新')
  })
  it('引用不存在', () => {
    expect(describeBranchUpdateError('Reference does not exist')).toContain('不存在')
  })
  it('422 兜底提示分支受保护或过期', () => {
    expect(describeBranchUpdateError('Validation Failed')).toContain('拒绝')
  })
  it('未知错误原样返回，空错误给通用提示', () => {
    expect(describeBranchUpdateError('something odd')).toBe('something odd')
    expect(describeBranchUpdateError(null)).toContain('失败')
  })
})
