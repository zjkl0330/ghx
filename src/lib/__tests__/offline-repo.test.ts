import { describe, expect, it } from 'vitest'
import { offlineKey, offlineSize, putOfflineFile, searchOffline, type OfflineRepo } from '../offline-repo'

function empty(): OfflineRepo {
  return { fullName: 'a/b', branch: 'main', savedAt: 0, files: {} }
}

describe('离线仓库', () => {
  it('保存、去重、按容量裁剪', () => {
    const r1 = putOfflineFile(empty(), 'README.md', 'hello')
    expect(r1.files['README.md'].content).toBe('hello')
    expect(putOfflineFile(r1, 'README.md', 'hello')).toBe(r1)
    const small = putOfflineFile(r1, 'big.txt', 'x'.repeat(21), 1, 25)
    expect(small.files['big.txt']).toBeUndefined()
    expect(offlineSize(putOfflineFile(r1, 'a.txt', '1234', 1, 25))).toBe(9)
  })

  it('搜索返回路径与行号，大小写不敏感', () => {
    const r = putOfflineFile(empty(), 'README.md', 'first\nGhx App\nthird')
    expect(searchOffline(r, 'ghx')).toEqual([{ path: 'README.md', line: 2, text: 'Ghx App' }])
    expect(searchOffline(r, '')).toEqual([])
    expect(offlineKey('A/B', 'Main')).toBe('a/b@main')
  })
})
