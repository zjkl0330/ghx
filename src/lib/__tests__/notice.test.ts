import { describe, expect, it } from 'vitest'
import {
  activeNotices,
  historyNotices,
  inVersionRange,
  parseAck,
  parseNotices,
  safeLink,
  serializeAck,
  shouldAck,
  shouldFetch,
  NOTICE_ACK_KEY,
  NOTICE_FETCH_KEY,
  NOTICE_URL,
  type Notice,
} from '../notice'

const n = (over: Partial<Notice> = {}): Notice => ({
  id: 'x',
  title: '标题',
  body: '',
  level: 'info',
  ...over,
})

describe('解析公告 JSON', () => {
  it('正常文件按顺序解析出来', () => {
    const list = parseNotices({
      notices: [
        { id: 'a', title: 'A', body: '# hi', level: 'warn' },
        { id: 'b', title: 'B' },
      ],
    })
    expect(list.map((x) => x.id)).toEqual(['a', 'b'])
    expect(list[0].level).toBe('warn')
    // 缺 level 时是 info，不能让界面拿到 undefined 去查表
    expect(list[1].level).toBe('info')
  })

  it('缺 id 或标题的条目直接丢掉，其它照留', () => {
    const list = parseNotices({
      notices: [{ id: '', title: '无 id' }, { id: 'ok', title: '' }, { id: 'b', title: 'B' }],
    })
    expect(list.map((x) => x.id)).toEqual(['b'])
  })

  it('id 重复时留第一条，作者复制粘贴不会出现两条一样的话', () => {
    const list = parseNotices({
      notices: [
        { id: 'dup', title: '第一句', level: 'info' },
        { id: 'dup', title: '第二句', level: 'warn' },
      ],
    })
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe('第一句')
  })

  it('非 http(s) 的链接一律不认：公告正文是可执行入口', () => {
    expect(parseNotices({ notices: [{ id: 'a', title: 'A', link: 'javascript:alert(1)' }] })[0].link).toBeUndefined()
    expect(parseNotices({ notices: [{ id: 'a', title: 'A', link: 'https://github.com/x' }] })[0].link).toBe(
      'https://github.com/x',
    )
  })

  it('坏日期不认，好日期保留', () => {
    expect(parseNotices({ notices: [{ id: 'a', title: 'A', until: '2026/12/31' }] })[0].until).toBeUndefined()
    expect(parseNotices({ notices: [{ id: 'a', title: 'A', until: '2026-12-31' }] })[0].until).toBe('2026-12-31')
  })

  it('不是对象、没有 notices、空串，都返回空表而不是抛错', () => {
    expect(parseNotices(null)).toEqual([])
    expect(parseNotices('oops')).toEqual([])
    expect(parseNotices({})).toEqual([])
    expect(parseNotices({ notices: 'nope' })).toEqual([])
  })
})

describe('版本区间', () => {
  it('两端都缺省时一律命中', () => {
    expect(inVersionRange('1.8.0')).toBe(true)
  })

  it('上限 0.9.99 拦住 1.0.0，但放行 0.9.5', () => {
    expect(inVersionRange('1.0.0', undefined, '0.9.99')).toBe(false)
    expect(inVersionRange('0.9.5', undefined, '0.9.99')).toBe(true)
  })

  it('下限含边界', () => {
    expect(inVersionRange('1.2.0', '1.2.0')).toBe(true)
    expect(inVersionRange('1.1.9', '1.2.0')).toBe(false)
  })

  it('1.10 大于 1.9：不许退回字符串比较', () => {
    expect(inVersionRange('1.10.0', '1.9.0', '1.9.99')).toBe(false)
  })

  it('写坏的上限当作不限，不因为作者手滑把公告全屏蔽', () => {
    expect(inVersionRange('1.8.0', undefined, 'abc')).toBe(true)
  })
})

describe('该显示哪几条', () => {
  it('critical 排最前，同级别按文件顺序', () => {
    const list = [n({ id: 'i1' }), n({ id: 'c1', level: 'critical' }), n({ id: 'w1', level: 'warn' }), n({ id: 'i2' })]
    expect(activeNotices(list, { version: '1.8.0' }).map((x) => x.id)).toEqual(['c1', 'w1', 'i1', 'i2'])
  })

  it('点过「知道了」的不再出现，但 critical 例外', () => {
    const list = [n({ id: 'a' }), n({ id: 'b', level: 'critical' })]
    const got = activeNotices(list, { version: '1.8.0', acked: ['a', 'b'] })
    expect(got.map((x) => x.id)).toEqual(['b'])
  })

  it('过期的（until 早于今天）不再显示；当天仍然显示', () => {
    const now = new Date(2026, 11, 6)
    const list = [n({ id: 'old', until: '2026-12-05' }), n({ id: 'today', until: '2026-12-06' })]
    expect(activeNotices(list, { version: '1.8.0', now }).map((x) => x.id)).toEqual(['today'])
  })

  it('版本不在区间里的不显示', () => {
    const list = [n({ id: 'old', maxVersion: '0.9.99' }), n({ id: 'all' })]
    expect(activeNotices(list, { version: '1.8.0' }).map((x) => x.id)).toEqual(['all'])
  })
})

describe('「知道了」与节流', () => {
  it('info / warn 会落盘，critical 不落', () => {
    expect(shouldAck(n({ level: 'info' }))).toBe(true)
    expect(shouldAck(n({ level: 'warn' }))).toBe(true)
    expect(shouldAck(n({ level: 'critical' }))).toBe(false)
  })

  it('ack 列表去重保序，脏值不留空项', () => {
    expect(parseAck('a, b ,,a,c')).toEqual(['a', 'b', 'c'])
    expect(parseAck(null)).toEqual([])
    expect(serializeAck(['a', 'b', 'a', ''])).toBe('a,b')
  })

  it('10 分钟内不重复拉取，时钟回拨时立刻拉', () => {
    const now = 1_700_000_000_000
    expect(shouldFetch(null, now)).toBe(true)
    expect(shouldFetch(now - 60_000, now)).toBe(false)
    expect(shouldFetch(now - 11 * 60_000, now)).toBe(true)
    // 换设备时时间可能倒退，不能因此永久不拉
    expect(shouldFetch(now + 60 * 60_000, now)).toBe(true)
  })

  it('键名不与下载 / 更新混用', () => {
    expect(NOTICE_ACK_KEY).not.toBe(NOTICE_FETCH_KEY)
    expect(NOTICE_URL.startsWith('https://')).toBe(true)
  })

  it('正文链接只放行 http(s)', () => {
    expect(safeLink(' https://a.b ')).toBe('https://a.b')
    expect(safeLink('javascript:1')).toBeNull()
    expect(safeLink(undefined)).toBeNull()
  })
})

describe('往期公告（N10）', () => {
  const mk = (id: string, level: 'critical' | 'warn' | 'info' = 'info') => ({
    id,
    title: `标题 ${id}`,
    body: '',
    level,
  })

  it('不按已读、过期、版本过滤 —— 历史就是全部', () => {
    const list = [
      mk('2026-12-20-a'),
      mk('2026-10-01-b'),
      { ...mk('2026-11-05-c'), until: '2026-11-06' },
      { ...mk('2026-09-01-d'), minVersion: '9.0.0' },
    ]
    expect(historyNotices(list)).toHaveLength(4)
  })

  it('带日期的编号按倒序排，新的在上', () => {
    const list = [mk('2026-10-01-b'), mk('2026-12-20-a'), mk('2026-11-05-c')]
    expect(historyNotices(list).map((n) => n.id)).toEqual([
      '2026-12-20-a',
      '2026-11-05-c',
      '2026-10-01-b',
    ])
  })

  it('编号不重复时保持原文件顺序（不瞎猜）', () => {
    const list = [mk('b'), mk('a'), mk('c')]
    expect(historyNotices(list).map((n) => n.id)).toEqual(['b', 'a', 'c'])
    const same = [mk('x'), { ...mk('x'), title: '同编号第二条' }]
    expect(historyNotices(same)[0].title).toBe('标题 x')
    expect(historyNotices(same)[1].title).toBe('同编号第二条')
  })

  it('空列表不炸', () => {
    expect(historyNotices([])).toEqual([])
  })
})
