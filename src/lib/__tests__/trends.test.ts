import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  REMOTE_TREND_SOURCES,
  TREND_SOURCES,
  TrendNetError,
  clearTrendMemory,
  fetchTrend,
  isRemoteTrendSource,
  loadTrendEntry,
  parseGitStock,
  parseHelloGitHub,
  parseRepoStats,
  repoStatsQuery,
  parseTrendEntry,
  peekTrend,
  saveTrendEntry,
  trendKey,
  trendPeriod,
  type TrendHttp,
} from '../trends'
import { memoryKV } from '../storage'

/* ------------------------------ 假数据 ------------------------------ */

/** GitStock 的一份真实响应（截取两条，字段与线上一致） */
function gitstockPayload(): unknown {
  return {
    date: '2026-12-08',
    period: 'daily',
    timezone: 'UTC',
    items: [
      {
        rank: 1,
        owner: 'RinDig',
        repo: 'icm-architect',
        description: 'Agent 技能：把任何流程设计成一个工作区',
        language: 'Python',
        language_color: '#3572A5',
        stars: 9334,
        forks: 877,
        stars_gained: 1293,
        captured_at: 1796716800,
        github_url: 'https://github.com/RinDig/icm-architect',
      },
      {
        rank: 2,
        owner: 'Niko1221',
        repo: 'Strata',
        description: '在任意消费级硬件上运行大型 AI 模型',
        language: 'C++',
        stars: 56876,
        forks: 100,
        stars_gained: 2852,
        captured_at: 1796716800,
      },
    ],
  }
}

/** HelloGitHub 的一份真实响应（截取两条） */
function helloPayload(): unknown {
  return {
    success: true,
    page: 1,
    has_more: true,
    data: [
      {
        full_name: 'baidu-baige/LoongSage',
        name: 'LoongSage',
        author: 'baidu-baige',
        title: '轻量易用的大模型强化学习框架',
        summary: '这是一款面向前沿大模型的工业级高效 Agentic RL 框架，提供开箱即用的配方。',
        primary_lang: 'Python',
        lang_color: '#3572A5',
        clicks_total: 1993,
        updated_at: '2026-11-27T20:24:11',
      },
      {
        full_name: 'someone/tiny',
        title: '小工具',
        primary_lang: 'Go',
        clicks_total: 3,
        updated_at: '2026-11-02T00:00:00Z',
      },
    ],
  }
}

beforeEach(() => {
  clearTrendMemory()
})

afterEach(() => {
  delete (globalThis as { Capacitor?: unknown }).Capacitor
  vi.restoreAllMocks()
})

/* ------------------------------- 解析 ------------------------------- */

describe('GitStock 解析', () => {
  it('名次从 1 开始连续编号，涨星带上 + 号', () => {
    const items = parseGitStock(gitstockPayload())
    expect(items).toHaveLength(2)
    expect(items[0].rank).toBe(1)
    expect(items[1].rank).toBe(2)
    expect(items[0].delta).toBe('+1293')
    expect(items[0].stars).toBe(9334)
    expect(items[0].repo.full_name).toBe('RinDig/icm-architect')
    expect(items[0].repo.full_name).toBe('RinDig/icm-architect')
    // 中文简介原样保留：上游已经用 description_lang=zh 翻过一次
    expect(items[0].repo.description).toContain('Agent 技能')
  })

  it('脏条目丢掉后名次重排，不留断号', () => {
    const raw = {
      items: [
        { owner: 'a', repo: 'ok1', stars: 10 },
        { owner: '', repo: 'no-owner' },
        { owner: 'with/slash', repo: 'bad' },
        { repo: 'no-owner2' },
        { owner: 'b', repo: 'ok2', stars: 5 },
        // 与第 1 条重名，大小写也算同一家
        { owner: 'A', repo: 'OK1', stars: 1 },
      ],
    }
    const items = parseGitStock(raw)
    expect(items.map((i) => i.repo.full_name)).toEqual(['a/ok1', 'b/ok2'])
    expect(items.map((i) => i.rank)).toEqual([1, 2])
  })

  it('涨星为 0 或缺字段时不摆「+0」', () => {
    const items = parseGitStock({
      items: [
        { owner: 'a', repo: 'x', stars_gained: 0 },
        { owner: 'b', repo: 'y' },
      ],
    })
    expect(items[0].delta).toBeNull()
    expect(items[1].delta).toBeNull()
  })

  it('星数缺失时记 null，不记 0 —— 界面据此隐藏「★ 0」', () => {
    const items = parseGitStock({ items: [{ owner: 'a', repo: 'x' }] })
    expect(items[0].stars).toBeNull()
    expect(items[0].repo.stargazers_count).toBe(0)
  })

  it('结构对不上时返回空数组，不抛错', () => {
    expect(parseGitStock(null)).toEqual([])
    expect(parseGitStock('nope')).toEqual([])
    expect(parseGitStock({ items: 'nope' })).toEqual([])
    expect(parseGitStock({ items: [] })).toEqual([])
  })

  it('仓库 id 是稳定的负数，不与真实仓库 id 撞车', () => {
    const a = parseGitStock({ items: [{ owner: 'a', repo: 'x' }] })[0].repo.id
    const b = parseGitStock({ items: [{ owner: 'a', repo: 'x' }] })[0].repo.id
    expect(a).toBe(b)
    expect(a).toBeLessThan(0)
  })
})

describe('HelloGitHub 解析', () => {
  it('拆出 owner/name，简介取 summary，星数标成 null', () => {
    const { items, hasMore } = parseHelloGitHub(helloPayload())
    expect(hasMore).toBe(true)
    expect(items).toHaveLength(2)
    expect(items[0].repo.owner).toBe('baidu-baige')
    expect(items[0].repo.name).toBe('LoongSage')
    expect(items[0].repo.description).toContain('Agentic RL')
    expect(items[0].stars).toBeNull()
    expect(items[0].delta).toBe('2.0k 热度')
  })

  it('没有 summary 时退回 title，总比空着强', () => {
    const { items } = parseHelloGitHub(helloPayload())
    expect(items[1].repo.description).toBe('小工具')
  })

  it('无时区的时间按 UTC 解析，不随本机时区漂一天', () => {
    const { items } = parseHelloGitHub(helloPayload())
    expect(items[0].repo.pushed_at).toBe('2026-11-27T20:24:11.000Z')
    // 已经带 Z 的原样保留
    expect(items[1].repo.pushed_at).toBe('2026-11-02T00:00:00.000Z')
  })

  it('缺 full_name 的条目丢掉，重复的只留一条', () => {
    const { items } = parseHelloGitHub({
      has_more: false,
      data: [
        { full_name: 'a/b' },
        { title: '没有全名' },
        { full_name: 'A/B' },
        { full_name: 'c' },
      ],
    })
    expect(items.map((i) => i.repo.full_name)).toEqual(['a/b'])
  })

  it('结构对不上时返回空列表', () => {
    expect(parseHelloGitHub(null)).toEqual({ items: [], hasMore: false })
    expect(parseHelloGitHub({ data: 'nope' }).items).toEqual([])
  })
})

/* ------------------------------- 取数 ------------------------------- */

describe('fetchTrend', () => {
  it('原站榜按周期请求，并要中文简介', async () => {
    const seen: string[] = []
    const http: TrendHttp = async (url) => {
      seen.push(url)
      return gitstockPayload()
    }
    const res = await fetchTrend('trending', { period: 'monthly', http })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toContain('https://gitstock.org/api/v1/github/trending')
    expect(seen[0]).toContain('period=monthly')
    expect(seen[0]).toContain('description_lang=zh')
    expect(res.hasMore).toBe(false)
    expect(res.items).toHaveLength(2)
  })

  it('精选按页请求', async () => {
    const seen: string[] = []
    const http: TrendHttp = async (url) => {
      seen.push(url)
      return helloPayload()
    }
    await fetchTrend('hellogithub', { page: 3, http })
    expect(seen[0]).toContain('page=3')
    expect(seen[0]).toContain('sort_by=featured')
  })

  it('返回的东西不是那个形状时明确报错，而不是当成空榜', async () => {
    const html: TrendHttp = async () => '<html>502 Bad Gateway</html>'
    await expect(fetchTrend('trending', { http: html })).rejects.toThrow('格式对不上')
    await expect(fetchTrend('hellogithub', { http: html })).rejects.toThrow('格式对不上')
  })

  it('网页端连不上精选时说的是跨域，不是「换个网络」', async () => {
    ;(globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => false }
    const net: TrendHttp = async () => {
      throw new TrendNetError('api.hellogithub.com', '连不上 api.hellogithub.com，换个网络再试')
    }
    await expect(fetchTrend('hellogithub', { http: net })).rejects.toThrow('跨域')
    // 原站榜回 ACAO: *，连不上就是实打实的网络问题，不该甩锅给跨域
    await expect(fetchTrend('trending', { http: net })).rejects.toThrow('换个网络再试')
    // 原生端（或注入通道时）不该出现「用 App 打开」这句话
    ;(globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true }
    await expect(fetchTrend('hellogithub', { http: net })).rejects.toThrow('换个网络再试')
  })
})

/* ------------------------------- 缓存 ------------------------------- */

describe('榜单缓存', () => {
  const items = () => parseGitStock(gitstockPayload())

  it('超过时限就当没缓存', () => {
    const raw = JSON.stringify({ at: 1000, items: items(), page: 1, hasMore: false })
    expect(parseTrendEntry(raw, 5000, 3000)).not.toBeNull()
    expect(parseTrendEntry(raw, 5000, 9000)).toBeNull()
  })

  it('时钟回拨不当成过期', () => {
    const raw = JSON.stringify({ at: 10_000, items: items(), page: 1, hasMore: false })
    expect(parseTrendEntry(raw, 5000, 1000)).not.toBeNull()
  })

  it('空列表的缓存不算缓存：宁可重新请求，也别让界面停在空态', () => {
    const raw = JSON.stringify({ at: 1000, items: [], page: 1, hasMore: false })
    expect(parseTrendEntry(raw, 5000, 2000)).toBeNull()
  })

  it('坏 JSON / 缺字段一律当没有', () => {
    expect(parseTrendEntry(null, 1000)).toBeNull()
    expect(parseTrendEntry('{', 1000)).toBeNull()
    expect(parseTrendEntry('{"items":[]}', 1000)).toBeNull()
    expect(parseTrendEntry('{"at":1,"items":"x"}', 1000)).toBeNull()
  })

  it('存进去能原样读出来，并按 (来源, 周期) 分开', async () => {
    const kv = memoryKV()
    const key = trendKey('trending', 'daily')
    await saveTrendEntry(kv, key, { at: 1000, items: items(), page: 1, hasMore: false })
    expect(peekTrend(key)?.items).toHaveLength(2)

    clearTrendMemory()
    const loaded = await loadTrendEntry(kv, key, 10_000, 2000)
    expect(loaded?.items.map((i) => i.repo.full_name)).toEqual([
      'RinDig/icm-architect',
      'Niko1221/Strata',
    ])
    // 另一个周期互不影响
    expect(await loadTrendEntry(kv, trendKey('trending', 'weekly'), 10_000, 2000)).toBeNull()
  })

  it('落盘时剔掉私有仓库', async () => {
    const kv = memoryKV()
    const list = items()
    list[0].repo.private = true
    await saveTrendEntry(kv, trendKey('trending', 'daily'), {
      at: 1000,
      items: list,
      page: 1,
      hasMore: false,
    })
    const raw = await kv.get('ghx.trends.v1.trending|daily')
    expect(raw).not.toBeNull()
    expect(JSON.parse(raw as string).items).toHaveLength(1)
  })
})

/* ------------------------------- 元数据 ------------------------------- */

describe('来源表', () => {
  it('两份第三方来源都在表里且字段齐全', () => {
    expect(REMOTE_TREND_SOURCES).toEqual(['trending', 'hellogithub'])
    for (const id of REMOTE_TREND_SOURCES) {
      const m = TREND_SOURCES[id]
      expect(m.id).toBe(id)
      expect(m.label.length).toBeGreaterThan(0)
      expect(m.home.startsWith('https://')).toBe(true)
      // 署名行要摆出「谁给的、哪个域名」，只有名字用户不知道是谁
      expect(m.provider.length).toBeGreaterThan(0)
      expect(m.providerHost).toContain('.')
      expect(m.fresh).toBeGreaterThan(0)
      expect(m.maxAge).toBeGreaterThan(m.fresh)
    }
  })

  it('只有原站榜跟着热门页的周期走', () => {
    expect(TREND_SOURCES.trending.period).toBe(true)
    expect(TREND_SOURCES.hellogithub.period).toBe(false)
  })

  it('周期映射与热门页三档一一对应', () => {
    expect(trendPeriod('day')).toBe('daily')
    expect(trendPeriod('week')).toBe('weekly')
    expect(trendPeriod('month')).toBe('monthly')
  })

  it('来源名校验只认这两家（缓存里可能存着旧值）', () => {
    expect(isRemoteTrendSource('trending')).toBe(true)
    expect(isRemoteTrendSource('hellogithub')).toBe(true)
    expect(isRemoteTrendSource('github')).toBe(false)
    expect(isRemoteTrendSource('ossinsight')).toBe(false)
    expect(isRemoteTrendSource(undefined)).toBe(false)
  })
})

describe('仓库统计批量补全', () => {
  it('把多个仓库拼成一个 GraphQL 查询并转义名字', () => {
    const req = repoStatsQuery([
      { full_name: 'a/b' },
      { full_name: 'c/d' },
      { full_name: 'a/b' },
      { full_name: 'bad' },
    ])
    expect(req).not.toBeNull()
    expect(req?.aliases).toEqual(['r0', 'r1'])
    expect(req?.fullNames).toEqual(['a/b', 'c/d'])
    expect(req?.query).toContain('r0: repository(owner: "a", name: "b")')
    expect(req?.query).toContain('stargazerCount forkCount primaryLanguage')
  })

  it('解析星数、fork 与语言；缺失的别名跳过', () => {
    const req = repoStatsQuery([{ full_name: 'a/b' }, { full_name: 'c/d' }])!
    const got = parseRepoStats(
      {
        r0: { stargazerCount: 123, forkCount: 45, primaryLanguage: { name: 'Rust' } },
        r1: null,
      },
      req.aliases,
      req.fullNames,
    )
    expect(got.get('a/b')).toEqual({ stars: 123, forks: 45, language: 'Rust' })
    expect(got.has('c/d')).toBe(false)
  })
})
