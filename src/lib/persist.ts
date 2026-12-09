/**
 * 响应缓存的落盘层。
 *
 * `ResponseCache` 活在内存里，进程一被杀就没了：冷启动进任何仓库页都是十几个
 * 请求重新打一遍，既慢又吃配额。这份把「只读的公开响应」写进设备存储，
 * 下次启动先拿它顶上，网络回来再替换。
 *
 * 三条纪律：
 *
 * ① **只存公开只读**。私有仓库的名字、Issue 正文属于账号数据，保险库把令牌
 *    加密放着，却把正文明文写进设备存储，等于白加密。所以落盘前按路径过一遍，
 *    不在白名单里的一个字都不写。
 *
 * ② **按账号分目录**。同一台设备上可能有多个账号，键里带账号 id，
 *    换号不会看到上一号的缓存。
 *
 * ③ **写盘不阻塞请求**。落盘是「有机会就做」，失败只记一次日志，不往上抛；
 *    读取是同步内存表 + 异步预加载，页面第一帧就能拿到。
 *
 * 与 `snapshot.ts` 的分工：那边存的是「列表页要立刻画出来的整页数据」，
 * 结构随页面走；这边存的是**原样的接口响应**，和内存缓存同一份格式，
 * 恢复后与「刚请求回来」没有区别，所以可以在任意接口上复用。
 */

import type { KV } from './storage'

/** 一条落盘缓存：值和它的写入时间、ETag */
export interface PersistEntry {
  /** 写入时间（毫秒） */
  at: number
  /** 服务端 ETag，用来下次条件请求（304 比 200 便宜得多） */
  etag?: string
  /** 原样响应体 */
  value: unknown
}

/** 一份文件最多存几条：设备存储有限，这是「常用页面的热缓存」而不是全量镜像 */
export const PERSIST_MAX = 40

/** 每条的体积上限。超过就不落盘 —— 一份代码目录列表能有好几百 KB */
export const PERSIST_MAX_BYTES = 96_000

/** 落盘缓存的存活时长。超过就当没有：接口数据放太久，用户会以为是现状 */
export const PERSIST_MAX_AGE = 12 * 60 * 60_000

const PREFIX = 'ghx.rc.v1'

/** 每个账号一份文件；一个账号的所有缓存条目都装在这一份 JSON 里 */
export function persistKey(tokenId: string): string {
  return `${PREFIX}.${tokenId}`
}

/**
 * 这条响应能不能落盘。
 *
 * 白名单而不是黑名单：新接口默认不存，误存私有数据的代价太大，漏存的代价只是
 * 少省一个请求。规则与 `anon.ts` 的 `canGoAnonymous` 保持同一套口径 ——
 * 「能匿名读的」就是「公开数据」，两者天然应当一致。
 */
const PERSISTABLE: readonly RegExp[] = [
  /^\/repos\/[^/]+\/[^/]+$/,
  /^\/repos\/[^/]+\/[^/]+\/(contents|readme|languages|topics|license)(\/.*)?$/,
  /^\/repos\/[^/]+\/[^/]+\/(branches|tags|commits|releases|forks|stargazers)(\/.*)?$/,
  /^\/users\/[^/]+$/,
  /^\/users\/[^/]+\/repos$/,
  /^\/users\/[^/]+\/starred$/,
]

export function isPersistable(path: string): boolean {
  const p = (path.split('?')[0] ?? '').replace(/\/+$/, '')
  if (p.includes('/actions/') || p.includes('/issues') || p.includes('/pulls')) return false
  return PERSISTABLE.some((re) => re.test(p))
}

/** 解析一整份落盘数据。任何一条有问题就丢那一条，不整份作废 */
export function parseStorage(
  raw: string | null,
  now: number = Date.now(),
  maxAge: number = PERSIST_MAX_AGE,
): Record<string, PersistEntry> {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object') return {}
  const out: Record<string, PersistEntry> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue
    const e = v as Partial<PersistEntry>
    if (typeof e.at !== 'number' || !Number.isFinite(e.at)) continue
    const age = now - e.at
    // 时钟回拨（年龄为负）与过期一律不要
    if (age < 0 || age > maxAge) continue
    if (e.value === undefined) continue
    out[k] = { at: e.at, ...(typeof e.etag === 'string' ? { etag: e.etag } : {}), value: e.value }
  }
  return out
}

/**
 * 更新一份落盘数据：写入 / 覆盖一条，然后按体积与条数裁剪。
 * 返回新的整份数据，由调用方一次性写回（一次 IO 比多次小写省电）。
 */
export function upsertStorage(
  data: Record<string, PersistEntry>,
  path: string,
  entry: PersistEntry,
  max: number = PERSIST_MAX,
  maxBytes: number = PERSIST_MAX_BYTES,
): Record<string, PersistEntry> {
  if (!isPersistable(path)) return data
  const size = JSON.stringify(entry.value ?? null).length
  if (size > maxBytes) return data
  const next: Record<string, PersistEntry> = { ...data, [path]: entry }
  const keys = Object.keys(next)
  if (keys.length > max) {
    keys
      .sort((a, b) => next[a].at - next[b].at)
      .slice(0, keys.length - max)
      .forEach((k) => delete next[k])
  }
  return next
}

/** 生产环境的最大落盘体积，超过就再裁一轮（防止很多小条目叠起来写爆存储） */
export const PERSIST_TOTAL_MAX_BYTES = 1_200_000

/**
 * 内存表 + 异步落盘。
 *
 * 装配在 `GitHubClient` 上：
 * - 构造时 `hydrate()` 把磁盘那份读进内存（解锁时调一次，别等页面挂载）；
 * - `request` 命中内存就直接返回；
 * - 请求成功且可落盘，就排一次写盘（同一拍里的多次写合并成一次）。
 */
export class PersistentCache {
  private data: Record<string, PersistEntry> = {}
  private ready = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private dirty = false

  constructor(
    private readonly kv: KV | null,
    private readonly tokenId: string,
  ) {}

  get size(): number {
    return Object.keys(this.data).length
  }

  /** 读盘。只做一次；失败当空，不影响使用 */
  async hydrate(): Promise<void> {
    this.ready = true
    if (!this.kv || !this.tokenId) return
    try {
      const raw = await this.kv.get(persistKey(this.tokenId))
      this.data = parseStorage(raw)
    } catch {
      this.data = {}
    }
  }

  /** 同步读：页面挂载时就要能用，不能等异步 */
  get<T>(
    path: string,
    maxAge: number = PERSIST_MAX_AGE,
    now: number = Date.now(),
  ): { at: number; etag?: string; value: T } | null {
    if (!this.ready) return null
    const e = this.data[path]
    if (!e) return null
    const age = now - e.at
    if (age < 0 || age > maxAge) {
      delete this.data[path]
      return null
    }
    return { at: e.at, ...(e.etag ? { etag: e.etag } : {}), value: e.value as T }
  }

  /** 只取 ETag：用来给「重新拉取」加条件请求，省一次完整往返 */
  etagOf(path: string, maxAge: number = PERSIST_MAX_AGE): string | undefined {
    const e = this.get(path, maxAge)
    return e?.etag
  }

  /** 写入并排队落盘。同一拍里多次写只落一次 */
  set(path: string, entry: PersistEntry, now: number = Date.now()): void {
    // 没有存储介质就没有「持久」可言，内存里也不必多留一份
    if (!this.kv || !this.tokenId) return
    if (!isPersistable(path)) return
    this.data = upsertStorage(this.data, path, { ...entry, at: now })
    this.dirty = true
    this.schedule()
  }

  /** 清掉某个前缀（写操作之后与内存缓存同步失效） */
  invalidate(prefix?: string): void {
    if (!prefix) {
      this.data = {}
      this.dirty = true
      this.schedule()
      return
    }
    let touched = false
    for (const k of Object.keys(this.data)) {
      if (k.startsWith(prefix)) {
        delete this.data[k]
        touched = true
      }
    }
    if (touched) {
      this.dirty = true
      this.schedule()
    }
  }

  private schedule(): void {
    if (this.timer || !this.kv || !this.tokenId) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, 800)
  }

  /** 立刻落盘。切后台、锁屏前调一次，别把最后几条丢在内存里 */
  async flush(): Promise<void> {
    if (!this.dirty || !this.kv || !this.tokenId) return
    this.dirty = false
    try {
      let text = JSON.stringify(this.data)
      if (text.length > PERSIST_TOTAL_MAX_BYTES) {
        // 超出总量上限：留最近的一半
        const keys = Object.keys(this.data).sort((a, b) => this.data[b].at - this.data[a].at)
        const keep: Record<string, PersistEntry> = {}
        for (const k of keys.slice(0, Math.floor(keys.length / 2))) keep[k] = this.data[k]
        this.data = keep
        text = JSON.stringify(keep)
      }
      await this.kv.set(persistKey(this.tokenId), text)
    } catch {
      /* 写不进去不影响本次会话，最多下次冷启动没得用 */
    }
  }
}
