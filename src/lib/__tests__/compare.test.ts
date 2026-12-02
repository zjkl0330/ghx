import { describe, expect, it } from 'vitest'
import {
  COMPARE_COMMIT_CAP,
  COMPARE_FILE_CAP,
  asPullFiles,
  commitSubject,
  compareStats,
  compareSummary,
  compareTruncation,
  swapCompare,
} from '../compare'
import type { CompareResult } from '../types'

const base = (patch: Partial<CompareResult> = {}): CompareResult => ({
  status: 'ahead',
  ahead_by: 3,
  behind_by: 0,
  total_commits: 3,
  ...patch,
})

describe('compareSummary', () => {
  it('ahead 说的是 head 比 base 多，别写反', () => {
    expect(compareSummary(base(), 'main', 'feature/x')).toBe('feature/x 比 main 多 3 个提交')
  })

  it('behind 是 head 落后', () => {
    expect(
      compareSummary(base({ status: 'behind', ahead_by: 0, behind_by: 5 }), 'main', 'old'),
    ).toBe('old 落后 main 5 个提交')
  })

  it('diverged 两个方向都要写出来', () => {
    const s = compareSummary(
      base({ status: 'diverged', ahead_by: 2, behind_by: 7 }),
      'main',
      'fork',
    )
    expect(s).toContain('领先 2')
    expect(s).toContain('落后 7')
    expect(s).toContain('分叉')
  })

  it('identical 不写「0 个提交」这种废话', () => {
    expect(
      compareSummary(
        base({ status: 'identical', ahead_by: 0, behind_by: 0, total_commits: 0 }),
        'main',
        'main',
      ),
    ).toBe('main 与 main 内容完全一致')
  })
})

describe('compareStats', () => {
  it('缺字段按 0，不让界面出现 NaN', () => {
    const r = { status: 'ahead' } as CompareResult
    expect(compareStats(r)).toEqual({ ahead: 0, behind: 0, commits: 0, files: 0 })
  })

  it('文件数看的是 files 数组，不是 total_commits', () => {
    const r = base({
      files: [
        { filename: 'a.ts', status: 'modified', additions: 1, deletions: 2, changes: 3 },
        { filename: 'b.ts', status: 'added', additions: 4, deletions: 0, changes: 4 },
      ],
    })
    expect(compareStats(r).files).toBe(2)
    expect(compareStats(r).commits).toBe(3)
  })
})

describe('asPullFiles', () => {
  it('patch 为空时不带这个键（exactOptionalPropertyTypes）', () => {
    const out = asPullFiles([
      { filename: 'a.bin', status: 'modified', additions: 0, deletions: 0, changes: 0 },
    ])
    expect(out[0]).not.toHaveProperty('patch')
  })

  it('重命名保留旧路径，diff 头才写得出「← 旧名」', () => {
    const out = asPullFiles([
      {
        filename: 'new.ts',
        previous_filename: 'old.ts',
        status: 'renamed',
        additions: 1,
        deletions: 1,
        changes: 2,
        patch: '@@ -1 +1 @@',
      },
    ])
    expect(out[0].previous_filename).toBe('old.ts')
    expect(out[0].patch).toBe('@@ -1 +1 @@')
  })

  it('传 undefined 得到空列表', () => {
    expect(asPullFiles(undefined)).toEqual([])
  })
})

describe('swapCompare', () => {
  it('交换后 base 与 head 对调', () => {
    expect(swapCompare({ base: 'main', head: 'dev' })).toEqual({ base: 'dev', head: 'main' })
  })
})

describe('commitSubject', () => {
  it('只取首行', () => {
    expect(commitSubject('fix: 修登录\n\n详细说明')).toBe('fix: 修登录')
  })

  it('空信息给一句人话，不留空白行', () => {
    expect(commitSubject('   ')).toBe('（没有提交信息）')
  })
})

describe('compareTruncation：截断提示', () => {
  const file = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      filename: `f${i}.ts`,
      status: 'modified' as const,
      additions: 1,
      deletions: 0,
      changes: 1,
    }))
  const commit = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      sha: `s${i}`,
      commit: { message: `c${i}`, author: null },
    }))

  it('文件正好到 300 个才算截断，299 不算', () => {
    expect(compareTruncation({ ...base(), files: file(COMPARE_FILE_CAP) }).files).toBe(true)
    expect(compareTruncation({ ...base(), files: file(COMPARE_FILE_CAP - 1) }).files).toBe(false)
  })

  it('total_commits 大于实到数才提示提交被截断', () => {
    const r = { ...base(), total_commits: 400, commits: commit(COMPARE_COMMIT_CAP) }
    expect(compareTruncation(r).commits).toBe(true)
  })

  it('总数与实到一致时不提示，哪怕正好 250 个', () => {
    const r = { ...base(), total_commits: 250, commits: commit(250) }
    expect(compareTruncation(r).commits).toBe(false)
  })

  it('没有 commits 字段时不误报', () => {
    const { commits: _omit, ...rest } = base()
    expect(compareTruncation({ ...rest, total_commits: 3 }).commits).toBe(false)
  })

  it('没有差异时两项都不提示', () => {
    const r = { ...base(), status: 'identical' as const, total_commits: 0, files: [] }
    expect(compareTruncation(r)).toEqual({ files: false, commits: false })
  })
})
