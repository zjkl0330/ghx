import { describe, expect, it } from 'vitest'
import type { ApiClient } from '../api'
import { REPO_SWITCHES, updateRepoSettings } from '../repo-admin'

describe('仓库功能开关', () => {
  it('Issues 与 Pull Requests 是两个独立开关', () => {
    const keys = REPO_SWITCHES.map((s) => s.key)
    expect(keys).toContain('has_issues')
    expect(keys).toContain('has_pull_requests')
    expect(keys.indexOf('has_issues')).not.toBe(keys.indexOf('has_pull_requests'))
  })

  it('保存时分别提交两个布尔字段', async () => {
    const calls: Array<{ path: string; init: unknown }> = []
    const client = {
      request: async (path: string, init: unknown) => {
        calls.push({ path, init })
        return { data: { name: 'r' } }
      },
    } as unknown as ApiClient
    await updateRepoSettings(client, 'me', 'r', { has_issues: false, has_pull_requests: true })
    expect(calls).toHaveLength(1)
    expect(calls[0].path).toBe('/repos/me/r')
    expect(calls[0].init).toEqual({
      method: 'PATCH',
      body: JSON.stringify({ has_issues: false, has_pull_requests: true }),
    })
  })
})
