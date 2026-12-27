import { describe, expect, it } from 'vitest'
import { FORK_IGNORE_KEY, parseForkIgnore, serializeForkIgnore } from '../fork-ignore'

describe('无视上游更新清单', () => {
  it('读写往返保留全部条目，统一小写', () => {
    const back = parseForkIgnore(serializeForkIgnore(new Set(['me/a', 'YOU/B'])))
    expect(back.has('me/a')).toBe(true)
    expect(back.has('you/b')).toBe(true)
    expect(back.size).toBe(2)
  })

  it('损坏或非数组数据按空清单处理，非法条目跳过', () => {
    expect(parseForkIgnore(null).size).toBe(0)
    expect(parseForkIgnore('not json').size).toBe(0)
    expect(parseForkIgnore('{"a":1}').size).toBe(0)
    const got = parseForkIgnore(JSON.stringify(['me/a', 'bad', '  me/c  ', 42, null]))
    expect([...got]).toEqual(['me/a', 'me/c'])
  })

  it('存储键固定，避免旧数据漂移', () => {
    expect(FORK_IGNORE_KEY).toBe('ghx.forkignore.v1')
  })
})
