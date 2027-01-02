import { canGoAnonymous, mergeQuota, quotaUpdate, shouldRetryWithToken, type Quota } from './anon'
import { requireArray } from './as-array'
import { ResponseCache, invalidationPrefixes, ttlFor } from './cache'
import { PersistentCache, PERSIST_MAX_AGE } from './persist'
import {
  findChineseReadmeLink,
  normalizeReadme,
  pickChineseReadmeFile,
  readmeDir,
  type ContentEntry,
  type RawReadme,
  type ReadmeFile,
} from './readme'
import { normalizeRepo, type RawRepo } from './repos'
import { parseLink } from './paging'
import type { KV } from './storage'
import { parseTokenExpiration } from './tokens'
import type {
  CompareResult,
  Fork,
  MergeUpstreamResult,
  Page,
  RateLimit,
  Release,
  Stargazer,
  Visibility,
  Workflow,
  WorkflowJob,
  WorkflowRun,
} from './types'
import { describeBranchUpdateError } from './branch-update'

export const DEFAULT_BASE_URL = 'https://api.github.com'

export class GitHubError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message)
    this.name = 'GitHubError'
  }
}

export class RateLimitError extends GitHubError {
  constructor(readonly resetAt: number) {
    super('触发 GitHub 限流', 403)
    this.name = 'RateLimitError'
  }
}

/**
 * 网络层失败：断网、DNS 解析不到、代理挂掉、被跨域拦截。
 * 这时浏览器抛的是原生 TypeError，文案按内核各不相同 —— Chromium 给
 * "Failed to fetch"，老 WebKit 给 "Load failed"，Firefox 给
 * "NetworkError when attempting to fetch resource"。这些句子对用户没有
 * 任何信息量，所以在这一层统一翻掉，别让它冒到界面上。
 * status 记 0：请求根本没拿到回复，和 GitHub 返回的 4xx/5xx 不是一回事。
 */
export class NetworkError extends GitHubError {
  constructor(
    /** 设备自己就没联网（navigator.onLine === false），文案可以更肯定 */
    readonly offline = false,
    readonly cause?: unknown,
  ) {
    super(offline ? '设备已离线，联网后再试' : '连不上 GitHub，检查网络或换加速站', 0)
    this.name = 'NetworkError'
  }
}

/** 各内核的网络层错误文案，加上 Node/undici 与常见 socket 错误码 */
const NET_FAIL_RE = /Failed to fetch|Load failed|NetworkError|fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_NETWORK/i

/** 判断是不是网络层失败。已包装过的 NetworkError 与外层原生 TypeError 都算。 */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof NetworkError) return true
  if ((err as Error)?.name === 'AbortError') return false
  const msg = (err as Error)?.message
  return typeof msg === 'string' && NET_FAIL_RE.test(msg)
}

function offlineNow(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 与浏览器一致的中断错误，供「调用方已取消」时同步抛出 */
function abortError(): Error {
  const e = new Error('请求已取消')
  e.name = 'AbortError'
  return e
}

interface RawError {
  message?: string
  documentation_url?: string
}

/** 把 GitHub 的错误码翻译成可操作的中文提示，避免用户看到裸 422。 */
export function describeError(status: number, body: unknown): string {
  const raw = (body ?? {}) as RawError
  switch (status) {
    case 401:
      return '令牌无效或已被吊销，请重新导入'
    case 403:
      return raw.message?.includes('rate limit')
        ? '触发限流，请等待配额重置'
        : '权限不足：该令牌没有执行此操作的 scope'
    case 404:
      return '仓库不存在，或令牌无权访问'
    case 409:
      if (/conflict|merge/i.test(raw.message ?? '')) {
        return '同步冲突：fork 与上游有冲突提交，需要手动解决后再同步'
      }
      return '资源状态冲突：工作流可能已停用，或该操作与当前状态不符'
    case 422:
      if (raw.message?.includes('workflow_dispatch')) {
        return '该工作流没有 workflow_dispatch 触发器，不能手动运行'
      }
      if (raw.message?.toLowerCase().includes('no ref found')) {
        return '分支或标签不存在，检查 ref 后重试'
      }
      if (raw.message?.includes('already_exists')) {
        return '同名资源已存在'
      }
      if (/upstream|merge|fork/i.test(raw.message ?? '')) {
        return '无法同步上游：fork 分支不存在、与上游没有共同历史，或上游不可用'
      }
      /*
       * 422 不止一种来源：建仓库撞上组织策略、参数不合法、search 分页越界都会用它。
       * 以前这里一口咬定「组织策略」，热门页只读搜索报 422 时就成了误导。
       */
      return '请求未被接受（422）：参数或可见度不符合要求，也可能是组织策略限制'
    case 451:
      return '仓库因法律原因不可用'
    default:
      return status >= 500 ? 'GitHub 服务异常，稍后重试' : raw.message ?? `请求失败 (${status})`
  }
}

/**
 * GraphQL 的「半个错误」：HTTP 200 也可能带 errors，而且常常只针对某几个别名。
 * `path[0]` 就是别名，据此判断是哪个仓库出的问题。
 */
export interface GraphQLError {
  type?: string
  message?: string
  path?: (string | number)[]
}

/**
 * 单次请求的超时（毫秒）。
 *
 * 为什么要这条线：fetch 没有内建超时。连着酒店 / 车站的 Wi-Fi 时，TCP 连上了
 * 但包回不来，fetch 既不 resolve 也不 reject —— 页面就永远停在骨架屏上，
 * 连「连不上 GitHub」那句错误都等不到。切基站、代理半死不活也是同一个症状。
 *
 * 25 秒是刻意留宽的：手机冷启动 + 加速站首次建连 + 大目录列表，正常也在 10 秒内；
 * 再长就只剩「用户已经开始怀疑 App 卡死」这一种可能了。
 */
export const REQUEST_TIMEOUT_MS = 25_000

/**
 * 规范上「不能有 body」的状态码。
 *
 * `new Response(body, { status })` 对这几个码会直接抛 TypeError，
 * 所以 `watchBody` 必须绕开重建 —— 详见那里的注释（v1.8.1 点 star 报「连不上」的根因）。
 * 101 是协议切换，浏览器不会把它交给 fetch，列在这里只是求全。
 */
const NULL_BODY_STATUS = new Set([101, 204, 205, 304])

/**
 * 上传 / 下载类请求的超时。
 *
 * 附件上传、日志 zip 这种是按体积算的，几十兆在 3G 上本来就要几分钟，
 * 用 25 秒会把正常请求误杀成「超时」。给到 3 分钟，只兜「永远回不来」。
 */
export const TRANSFER_TIMEOUT_MS = 180_000

export interface ClientOptions {
  token: string
  baseUrl?: string
  fetchImpl?: typeof fetch
  /** 网络层失败后重试的等待毫秒数，默认 400；单测传 0 免得白等 */
  retryDelayMs?: number
  /** 单次请求超时，默认 REQUEST_TIMEOUT_MS；单测传小值 */
  timeoutMs?: number
  /**
   * 匿名客户端：公开只读接口优先拿它发，省令牌额度。
   * 不传则所有请求都带令牌（老行为）。
   */
  anonClient?: GitHubClient | null
  /**
   * 这个客户端服务的账号 id。缓存与「能不能匿名」都按它判断 ——
   * 空表示没有账号，匿名请求不会被当成「能省一次令牌」。
   */
  tokenId?: string | null
  /** 设备存储；传了就启用落盘缓存（冷启动不用重新拉一遍） */
  kv?: KV | null
}

/**
 * 各领域模块只需要「发请求 + 缓存」这一件事，不必依赖整个客户端。
 * 这样单测里塞一个假对象就能测业务逻辑，不用起 fetch。
 */
export type ApiClient = Pick<GitHubClient, 'request'>

/** request 的开关。抽成具名类型是为了让 rawRequest 能原样转发 */
export interface RequestOpts {
  /** 强制回源：轮询与刷新按钮用它 */
  fresh?: boolean
  /** 打 If-None-Match，304 复用本地那份（通知这类高频轮询） */
  conditional?: boolean
  /** 允许写操作重试一次（PUT / DELETE 这类幂等操作） */
  retryable?: boolean
}

/** 请求计数：真发出去几次、省下来几次。只增不减，进程内存里，不做上报 */
export interface RequestStats {
  /**
   * **走到 `fetch` 的次数**：内存/磁盘命中、并发合并不计，但一次业务请求里的
   * 重试与匿名降级会各算一次（它们各自真的发了请求）。
   */
  requests: number
  /** 内存缓存命中 */
  memoryHits: number
  /** 落盘缓存命中（冷启动第一屏） */
  diskHits: number
  /** 被并发合并掉的请求 */
  coalesced: number
  /** 304 协商命中：打了一次网络，但没下 body，也不扣额度 */
  notModified: number
}

/**
 * GitHub REST 客户端。只做传输与归一化，不含业务判断。
 * baseUrl 可指向镜像，用于直连 github.com 不通时的降级。
 */
export class GitHubClient {
  readonly baseUrl: string
  private readonly token: string
  private readonly fetchImpl: typeof fetch
  private readonly retryDelayMs: number
  /** 单次请求超时；0 表示不限（少数按体积算的传输） */
  private readonly timeoutMs: number
  /**
   * 匿名客户端。公开只读接口优先拿它发，省下令牌那份额度；
   * 匿名报错（404 / 401 / 403）再换本客户端带令牌重发一次。
   * 不传就是老行为 —— 所有请求都带令牌。
   */
  private readonly anonClient: GitHubClient | null
  /** 这个客户端服务的账号 id；判「能不能匿名」与缓存归属都看它 */
  readonly tokenId: string | null
  /** 两份额度分开记：令牌那份与匿名那份是独立的预算 */
  quota: Quota = { token: null, anon: null }
  /**
   * 落盘缓存。内存那份进程一死就没了，冷启动每个仓库页又要十几个请求；
   * 这份把公开只读响应写进设备存储，下次打开先顶上。
   * 没有 kv 时为 null，行为与以前一致。
   */
  private readonly persist: PersistentCache | null
  /** 请求级缓存，跟着 client 走：换令牌就是新实例，不会串数据 */
  private readonly cache = new ResponseCache()
  /**
   * 同一个 GET 的并发合并表（path → 进行中的请求）。
   *
   * 键只用 path：缓存键与配额都跟着 client 实例走，而实例按账号（tokenId）创建，
   * 所以这里不需要再拼 provider / 账号前缀 —— 换账号是新实例，表天然是空的。
   */
  private readonly inflight = new Map<string, Promise<Page<unknown>>>()
  /**
   * 请求与省下来的次数。
   *
   * 用来回答「这个版本到底少发了多少请求」：requests 是真的打到网络的次数，
   * 其余四项都是省下来的。故意不做自增上报 —— 全是本地计数，没有额外请求。
   */
  readonly stats: RequestStats = {
    requests: 0,
    memoryHits: 0,
    diskHits: 0,
    coalesced: 0,
    notModified: 0,
  }
  rate: RateLimit | null = null
  scopes: string[] = []
  /**
   * 令牌过期时间（ISO）。来自 `github-authentication-token-expiration` 响应头，
   * 永久令牌与匿名请求没有这个头，所以保持 null 表示「不知道」，不是「永不过期」。
   */
  tokenExpiresAt: string | null = null

  constructor(opts: ClientOptions) {
    // 空令牌 = 匿名客户端，只读公开数据（热门、搜索、仓库页）。
    // 必须真的空着，不能留着 `Bearer ` 这个半截头 —— GitHub 见到它会直接 401 Bad credentials，
    // 而不是按匿名请求处理。
    this.token = (opts.token ?? '').trim()
    this.baseUrl = (opts.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch.bind(globalThis)
    this.retryDelayMs = opts.retryDelayMs ?? 400
    this.timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS
    this.anonClient = this.token ? (opts.anonClient ?? null) : null
    this.tokenId = opts.tokenId ?? null
    this.persist = opts.kv && this.tokenId ? new PersistentCache(opts.kv, this.tokenId) : null
  }

  /**
   * 把落盘缓存读进内存。
   *
   * 解锁那一刻调一次：页面挂载后再读盘是异步的，第一帧必然先画骨架。
   * 已经读过就直接返回，重复调没有代价。
   */
  async hydrate(): Promise<void> {
    await this.persist?.hydrate()
  }

  /** 立即把待写的缓存落盘（切后台、锁库前调一次） */
  async flushCache(): Promise<void> {
    await this.persist?.flush()
  }

  /** 有令牌才带 Authorization。没令牌时裸发，走 GitHub 的匿名配额。 */
  private authHeaders(): Record<string, string> {
    return this.token ? { Authorization: `Bearer ${this.token}` } : {}
  }

  /** 匿名客户端没有写权限，界面据此收起 star / 新建这类按钮 */
  get anonymous(): boolean {
    return this.token.length === 0
  }

  /**
   * 发请求，带超时与一次网络层重试。
   *
   * 手机上「Failed to fetch」多半是切基站、锁屏后重连、代理抖一下这种瞬时故障，
   * 隔几百毫秒重发一次就能救回来，比让用户看到红条再自己点刷新体验好得多。
   * 只重试 GET：写操作重发可能重复建仓库、重复评论。
   *
   * 超时也要重试一次：挂死多半发生在建连阶段，换一条路（比如刚切到 4G）就好了。
   * 但两次都挂死就不再等 —— 抛 NetworkError，界面才有「检查网络或换加速站」可点。
   *
   * AbortError 的归属要分清：`init.signal` 上是**调用方**主动取消（切页、卸载），
   * 原样抛出，不能变成「网络错误」压在正常页面上；超时是自己掐的，必须转成
   * NetworkError，否则用户看到的是英文 "The operation was aborted"。
   */
  private async send(url: string, init: RequestInit, retryable: boolean): Promise<Response> {
    const tries = retryable ? 2 : 1
    for (let i = 0; i < tries; i += 1) {
      try {
        return await this.fetchOnce(url, init)
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') throw err
        if (i < tries - 1) {
          if (this.retryDelayMs > 0) await sleep(this.retryDelayMs)
          continue
        }
        throw new NetworkError(offlineNow(), err)
      }
    }
    throw new NetworkError(offlineNow())
  }

  /** 单次发送：套一层超时，把「自己掐断的超时」转成网络错误；调用方取消保持原样 */
  private async fetchOnce(url: string, init: RequestInit): Promise<Response> {
    const outer = init.signal
    // 调用方已经取消了，没必要真发出去
    if (outer?.aborted) throw abortError()
    // 口径：走到 fetch 就算一次网络尝试（缓存命中与并发合并不到这里）
    this.stats.requests += 1
    if (this.timeoutMs <= 0) return this.fetchImpl(url, init)

    const ctrl = new AbortController()
    let timedOut = false
    const onOuterAbort = () => ctrl.abort()
    outer?.addEventListener('abort', onOuterAbort)

    const timer = setTimeout(() => {
      timedOut = true
      // 到点就把监听摘掉：调用方之后再 abort 也不会重复触发
      outer?.removeEventListener('abort', onOuterAbort)
      ctrl.abort()
    }, this.timeoutMs)

    const cleanup = () => {
      clearTimeout(timer)
      outer?.removeEventListener('abort', onOuterAbort)
    }
    // 超时是自己掐的 → NetworkError；调用方取消 → 原样抛 AbortError（既有单测锁着）
    const asNetwork = (err: unknown) => (timedOut ? new NetworkError(offlineNow(), err) : err)

    let res: Response
    try {
      res = await this.fetchImpl(url, { ...init, signal: ctrl.signal })
    } catch (err) {
      cleanup()
      throw asNetwork(err)
    }
    return this.watchBody(res, cleanup, asNetwork)
  }

  /**
   * 把超时的生命线从「响应头回来」延长到「body 读完」。
   *
   * fetch 在响应头到达时就 resolve 了，`res.text()` 才开始搬数据。代理半死、
   * 中间设备劫持后只回头不回包时，`res.text()` 会永远 pending —— 曾经的实现把
   * clearTimeout 放在 fetchOnce 的 finally 里，头一到就清掉，等于只兜住了前半程。
   *
   * 这里用一条直通的 TransformStream 套住 body：流读完（flush）才清计时器，
   * 读取失败则由 guard 的 finally 兜底。到点掐断时上游以 AbortError 结束，
   * 读它的调用方拿到 NetworkError。
   */
  private watchBody(res: Response, cleanup: () => void, asNetwork: (err: unknown) => unknown): Response {
    /*
     * 204 / 205 / 304 一律不包，**不能只看 `res.body` 是否为 null**。
     *
     * 这是 v1.8.1 那轮加超时后冒出来的真故障：star 的 PUT、取消 star 的 DELETE
     * 都回 204，本来「没有 body」该走上面那条捷径回去。但 `res.body` 并不总为 null ——
     * 经代理 / Service Worker / 部分 WebView 时，204 会带回来一个空的 ReadableStream。
     * 于是走到下面 `new Response(body, { status: 204 })`，规范禁止 null body status
     * 带体，构造器直接抛 `TypeError: Response constructor: Invalid response status code 204`，
     * 被 `asNetwork` 包成 NetworkError —— 界面显示「连不上 GitHub，检查网络或换加速站」。
     * 症状极具误导性：浏览一切正常（GET 200 有体，走不到这条路），只有点 star 报错。
     * 用户实测就是「点 star 会显示连不上 github」，且只在 v1.8.1 之后出现。
     */
    if (!res.body) {
      cleanup()
      return res
    }
    if (NULL_BODY_STATUS.has(res.status)) {
      cleanup()
      return res
    }
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      cleanup()
    }
    const body = res.body.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        // 正常读完：上游 end → flush，这时才摘计时器
        flush: done,
      }),
    )
    // 重造一个 Response 只为换掉 body；status / headers（限流、ETag、Link）原样保留
    const out = new Response(body, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
    })
    // 读失败一律过一遍 asNetwork：超时转 NetworkError，主动取消保持 AbortError
    const guard = (fn: () => Promise<unknown>) => async () => {
      try {
        return await fn()
      } catch (err) {
        throw asNetwork(err)
      } finally {
        done()
      }
    }
    out.text = guard(out.text.bind(out)) as typeof out.text
    out.json = guard(out.json.bind(out)) as typeof out.json
    out.blob = guard(out.blob.bind(out)) as typeof out.blob
    out.arrayBuffer = guard(out.arrayBuffer.bind(out)) as typeof out.arrayBuffer
    return out
  }

  /** 手动清缓存。刷新按钮与下拉刷新用得到 */
  clearCache(prefix?: string): void {
    this.cache.invalidate(prefix)
  }

  /** 给需要裸 fetch 的接口（日志 zip、附件上传）取令牌，不要拿去打日志 */
  get authToken(): string {
    return this.token
  }

  get cacheSize(): number {
    return this.cache.size
  }

  /**
   * 统一的请求入口。
   * GET 默认走缓存（TTL 按路径分档）；传 fresh 可强制回源，轮询与刷新按钮用它。
   * 写操作成功后按前缀清掉受影响的缓存，保证改完立刻能看见新数据。
   *
   * conditional=true 时会带上 If-None-Match，304 直接复用本地那份，
   * 用于通知这类「高频轮询但大部分时候没变化」的接口。
   *
   * retryable=true 显式允许**写操作**重试一次。默认只有 GET 重试：POST 重发会建出
   * 重复资源（建仓库、发评论），所以不能一刀切。但 PUT / DELETE 是幂等的
   * （重复执行结果相同），重试安全 —— 点 star 恰好是 PUT，手机切基站抖一下
   * 就冒「连不上 GitHub」而浏览一切正常，就是这里不重试造成的。
   * 之所以做成显式开关而不是「PUT/DELETE 一律重试」：DELETE 还有删仓库这类
   * 一次性的活，重发可能撞上 404 反而误导，风险交给调用方自己判断。
   */
  async request<T>(
    path: string,
    init: RequestInit = {},
    opts: RequestOpts = {},
  ): Promise<Page<T>> {
    const method = (init.method ?? 'GET').toUpperCase()
    /*
     * 同一个 GET 的并发合并。
     *
     * 首屏一挂载，收藏 / 仓库 / 热门可能同时对同一接口发请求（组件各自 useEffect），
     * 字节完全一样，多发的每一次都在扣额度。这里按 path 合并：后来的直接等前一次的结果。
     *
     * 三种请求不合并，各自回源：
     *   · fresh —— 语义就是「我就要新的」；
     *   · conditional —— 它是来问 304 的，合并掉会掩盖调用方自己的节奏；
     *   · 带 signal —— 取消是调用方自己的意图，合并之后一次取消会把别人的请求一起掐掉。
     */
    const mergeable = method === 'GET' && !opts.fresh && !opts.conditional && !init.signal
    if (mergeable) {
      const joined = this.inflight.get(path)
      if (joined) {
        this.stats.coalesced += 1
        return (await joined) as Page<T>
      }
    }

    const job = this.rawRequest<T>(path, init, opts)
    if (mergeable) {
      this.inflight.set(path, job as Promise<Page<unknown>>)
      // 两个 handler 都要给：只挂 finally 会在失败时留下一个没人处理的拒绝
      job.then(
        () => this.inflight.delete(path),
        () => this.inflight.delete(path),
      )
    }
    return job
  }

  /** 真正的请求流程。并发合并与命中计数在上面的 request 里 */
  private async rawRequest<T>(
    path: string,
    init: RequestInit = {},
    opts: RequestOpts = {},
  ): Promise<Page<T>> {
    // requests 计数已挪到 fetchOnce：那里才是「真的走到网络」的唯一入口，
    // 内存/磁盘命中与并发合并不应计入，重试与匿名降级各算一次。
    const method = (init.method ?? 'GET').toUpperCase()
    // 条件请求必须真的打网络（304 很便宜），所以不读缓存；但拿到新数据仍要写回去
    const readCache = method === 'GET' && !opts.fresh && !opts.conditional
    // 刷新来的新数据也要落盘：冷却期已过时「刷新」是唯一会真打网络的路径，
    // 不写的话落盘缓存永远停在上一次冷启动那一刻
    const writeCache = method === 'GET'

    if (readCache) {
      const hit = this.cache.getEntry<T>(path, ttlFor(path))
      // 命中时带上当前配额信息，避免把很久以前的剩余次数显示给用户
      if (hit) {
        this.stats.memoryHits += 1
        return { data: hit.value, rate: this.rate, scopes: this.scopes, link: parseLink(null) }
      }
      /*
       * 内存没有，再看设备存储那份 —— 这是冷启动的第一屏来源。
       * 它比内存那份老（可能几个小时前），所以只在内存没有时才用，
       * 而且用的时候把 ETag 回填进内存，下一次重新拉取就能走 304 协商。
       */
      const disk = this.persist?.get<T>(path, PERSIST_MAX_AGE)
      if (disk) {
        this.stats.diskHits += 1
        this.cache.set(path, disk.value, disk.at, disk.etag)
        return { data: disk.value, rate: this.rate, scopes: this.scopes, link: parseLink(null) }
      }
    }

    // 条件请求要能拿到「过期了但还留着」的那份，所以用 peek 而不是 get
    const stale = method === 'GET' && opts.conditional ? this.cache.peek<T>(path) : null
    const ifNoneMatch: Record<string, string> = stale?.etag ? { 'If-None-Match': stale.etag } : {}

    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}`
    const retryable = method === 'GET' || opts.retryable === true

    /*
     * 公开只读接口先拿匿名额度发一次。
     *
     * 匿名额度（60 次/小时的那份 core，或未登录用户 10 次/分钟的搜索）是**另一份**
     * 预算，和令牌那 5000 次完全分开。公开数据带不带令牌拿到的字节都一样，
     * 那就先用不花钱的那份；匿名报 404（私有仓库）/ 401 / 403（要登录、被限流）
     * 再换令牌重发一次 —— 多花一次往返，省下一次令牌额度。
     *
     * 只有真的把请求发出去过才降级：缓存命中、304 协商命中都不会走到这里。
     */
    let res: Response | null = null
    if (this.anonClient && canGoAnonymous(method, path, this.tokenId)) {
      try {
        res = await this.anonClient.send(
          url,
          {
            ...init,
            headers: {
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              ...(init.body ? { 'Content-Type': 'application/json' } : {}),
              ...ifNoneMatch,
              ...(init.headers as Record<string, string> | undefined),
            },
          },
          retryable,
        )
        // 304 / 204 对匿名同样是有效答复（没变化 / 没有内容），不必再问一次令牌
        if (!res.ok && res.status !== 304 && shouldRetryWithToken(res.status)) {
          res = null
        }
      } catch (err) {
        /*
         * 网络层挂了：换令牌也一样连不上，原样抛出去。
         * 以前这里写的是「记成一次失败」，结果反而把 NetworkError 吞掉、
         * 又拿令牌把整个请求重打一遍（还带两次重试），最后报的是令牌那条路的错 ——
         * 一次断网被记成了三次失败。调用方主动取消（AbortError）与网络错误都必须抛。
         */
        throw err
      }
    }

    const anonymous = res !== null && res.status < 400
    if (!res) {
      res = await this.send(
        url,
        {
          ...init,
          headers: {
            Accept: 'application/vnd.github+json',
            ...this.authHeaders(),
            'X-GitHub-Api-Version': '2022-11-28',
            ...(init.body ? { 'Content-Type': 'application/json' } : {}),
            ...ifNoneMatch,
            ...(init.headers as Record<string, string> | undefined),
          },
        },
        retryable,
      )
    }

    const rate = this.readRate(res.headers)
    this.rate = rate
    // 匿名响应也要记额度，但记到 anon 那一份；两份混在一起会让用户以为配额没扣
    this.quota = mergeQuota(this.quota, quotaUpdate(res.headers, anonymous, path))
    const scopes0 = res.headers.get('x-oauth-scopes')
    if (scopes0 !== null) {
      this.scopes = scopes0
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    }
    // 过期时间只在带令牌的请求里出现；匿名请求没有这个头，别把上一次的值抹掉
    const exp0 = res.headers.get('github-authentication-token-expiration')
    if (exp0 !== null) this.tokenExpiresAt = parseTokenExpiration(exp0)
    const link = parseLink(res.headers.get('link'))
    const etag = res.headers.get('etag') ?? undefined

    // 304：没变化，把本地那份的时间戳刷新一下，界面照常渲染，只是知道「无新数据」
    if (res.status === 304) {
      this.stats.notModified += 1
      if (stale) this.cache.set(path, stale.value, Date.now(), stale.etag)
      return { data: (stale?.value ?? null) as T, rate, scopes: this.scopes, link, notModified: true }
    }

    if (res.status === 204) {
      if (method !== 'GET') this.cache.applyInvalidation(method, path)
      return { data: null as T, rate, scopes: this.scopes, link }
    }

    const text = await res.text()
    const body: unknown = text ? safeJson(text) : null

    if (!res.ok) {
      if (res.status === 403 && rate && rate.remaining === 0) {
        throw new RateLimitError(rate.reset)
      }
      throw new GitHubError(describeError(res.status, body), res.status, body)
    }

    if (writeCache) {
      const now = Date.now()
      this.cache.set(path, body as T, now, etag)
      // 公开只读的响应顺手落盘：下次冷启动直接有内容，不用再花一次配额
      this.persist?.set(path, { at: now, ...(etag ? { etag } : {}), value: body })
    }
    if (method !== 'GET') {
      this.cache.applyInvalidation(method, path)
      // 内存清了，磁盘那份也得清，否则下次冷启动又把刚改掉的数据读回来
      const targets = invalidationPrefixes(method, path)
      if (targets === 'all') this.persist?.invalidate()
      else if (targets.length > 0) for (const prefix of targets) this.persist?.invalidate(prefix)
    }

    return { data: body as T, rate, scopes: this.scopes, link }
  }

  /**
   * GraphQL 端点。只有 github.com 官方端点同构可用 —— 自建镜像与 GHES 都没有
   * `/graphql`，拿 REST 的 baseUrl 拼过去只会 404，所以这里返回 null，
   * 让调用方退回逐条 REST。
   */
  get graphqlUrl(): string | null {
    return this.baseUrl === DEFAULT_BASE_URL ? `${DEFAULT_BASE_URL}/graphql` : null
  }

  /**
   * 发一个 GraphQL 查询。
   *
   * 存在的唯一理由是「一次问多个仓库」：REST 没有批量端点，25 个仓库要看发行版
   * 资产就得 25 次请求；GraphQL 把这些别名塞进一个查询，实测 cost 仍是 1 点。
   *
   * 不重试 —— POST 重发在语义上不安全，失败交给调用方整批降级。
   * HTTP 200 也可能带 errors（部分别名 NOT_FOUND），所以 errors 原样返回，由上层判断。
   */
  async graphql<T = unknown>(
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<{ data: T | null; errors: GraphQLError[]; rate: RateLimit | null }> {
    const url = this.graphqlUrl
    if (!url) throw new GitHubError('当前线路不支持 GraphQL', 404, null)

    const res = await this.send(
      url,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'Content-Type': 'application/json',
          ...this.authHeaders(),
        },
        body: JSON.stringify(variables ? { query, variables } : { query }),
      },
      false,
    )

    const rate = this.readRate(res.headers)
    this.rate = rate
    const text = await res.text()
    const body = text ? safeJson(text) : null

    if (!res.ok) {
      if (res.status === 403 && rate && rate.remaining === 0) throw new RateLimitError(rate.reset)
      throw new GitHubError(describeError(res.status, body), res.status, body)
    }

    const payload = (body ?? {}) as { data?: T; errors?: GraphQLError[] }
    return {
      data: payload.data ?? null,
      errors: Array.isArray(payload.errors) ? payload.errors : [],
      rate,
    }
  }

  /**
   * 取纯文本（diff、raw 文件）。这类响应体积可能很大，而且「看一次就够了」，
   * 不进 JSON 缓存，也不做 ETag 协商。
   */
  async rawText(
    path: string,
    opts: { accept?: string; maxBytes?: number } = {},
  ): Promise<{ text: string; status: number; rate: RateLimit | null; truncated: boolean }> {
    const url = path.startsWith('http') ? path : `${this.baseUrl}${path}`
    const res = await this.send(
      url,
      {
        headers: {
          Accept: opts.accept ?? 'application/vnd.github.raw',
          ...this.authHeaders(),
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
      true,
    )
    const rate = this.readRate(res.headers)
    this.rate = rate
    if (!res.ok) {
      const text = await res.text()
      throw new GitHubError(describeError(res.status, safeJson(text)), res.status, safeJson(text))
    }
    const text = await res.text()
    const limit = opts.maxBytes ?? 2_000_000
    if (text.length > limit) {
      return { text: text.slice(0, limit), status: res.status, rate, truncated: true }
    }
    return { text, status: res.status, rate, truncated: false }
  }

  /**
   * 取二进制（目前只有私有仓库的正文图片走这里）。
   *
   * 为什么不能直接把 raw 地址塞给 `<img>`：`raw.githubusercontent.com`
   * 对带 `Authorization` 的跨域请求预检回 403，图床这条路走不通；
   * 而 `api.github.com` 的预检回 204 且放行 `Authorization`。
   * 所以先带令牌取回字节，再在调用方换成 `blob:` 地址。
   *
   * 不进 JSON 缓存 —— 图有自己的 LRU，且这里只负责「拿一次」。
   */
  async rawBlob(url: string): Promise<Blob> {
    const target = url.startsWith('http') ? url : `${this.baseUrl}${url}`
    const res = await this.send(
      target,
      {
        headers: {
          Accept: 'application/vnd.github.raw',
          ...this.authHeaders(),
          'X-GitHub-Api-Version': '2022-11-28',
        },
      },
      true,
    )
    const rate = this.readRate(res.headers)
    this.rate = rate
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      throw new GitHubError(describeError(res.status, safeJson(text)), res.status, safeJson(text))
    }
    return res.blob()
  }

  /**
   * 上传发行版附件这条路走不通，留个记录免得以后又试一遍。
   *
   * 端点本身没问题：`POST https://uploads.github.com/repos/{o}/{r}/releases/{id}/assets?name=x`
   * 用 curl 带令牌直传能拿到 201。问题在跨域 —— 这个域名（以及它前面的 Azure Blob）
   * 响应里**没有** `Access-Control-Allow-Origin`，预检也过不去，
   * 所以 WebView 里的 fetch 无论怎么发都读不到结果，原生 CapacitorHttp 也不支持
   * 二进制请求体（JS 字符串过桥后按 UTF-8 编码，会把 APK 传坏）。
   * 因此界面上不提供上传，只给「网页上传」入口。
   */

  private readRate(headers: Headers): RateLimit | null {
    const limit = headers.get('x-ratelimit-limit')
    const remaining = headers.get('x-ratelimit-remaining')
    const reset = headers.get('x-ratelimit-reset')
    if (!limit || !remaining || !reset) return null
    return { limit: Number(limit), remaining: Number(remaining), reset: Number(reset) }
  }

  /** 当前登录用户，用于确认令牌归属。 */
  async whoami() {
    return this.request<{ login: string; name: string | null; id: number; avatar_url?: string }>('/user')
  }

  /** 分页拉取当前账号可见的仓库，按最近推送排序。 */
  async listRepos(page = 1, perPage = 30, fresh = false) {
    const query = new URLSearchParams({
      per_page: String(perPage),
      page: String(page),
      sort: 'pushed',
      direction: 'desc',
      affiliation: 'owner,collaborator,organization_member',
    })
    const { data, rate, scopes } = await this.request<RawRepo[]>(`/user/repos?${query.toString()}`, {}, { fresh })
    return { data: requireArray<RawRepo>(data, '/user/repos').map(normalizeRepo), rate, scopes }
  }

  /** 修改单个仓库的可见度。需要 Administration: write 权限。 */
  async setVisibility(owner: string, repo: string, visibility: Visibility) {
    const { data, rate, scopes } = await this.request<RawRepo>(`/repos/${owner}/${repo}`, {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    })
    return { data: normalizeRepo(data), rate, scopes }
  }

  async repo(owner: string, name: string, fresh = false) {
    const { data, rate, scopes } = await this.request<RawRepo>(`/repos/${owner}/${name}`, {}, { fresh })
    return { data: normalizeRepo(data), rate, scopes }
  }

  /** 归档/取消归档。归档后仓库变只读，编辑文件、开 issue 都会被拒。 */
  async setArchived(owner: string, name: string, archived: boolean) {
    const { data, rate, scopes } = await this.request<RawRepo>(`/repos/${owner}/${name}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived }),
    })
    return { data: normalizeRepo(data), rate, scopes }
  }

  /**
   * 改仓库简介、主页与话题。
   * topics 走独立端点（PUT，整体覆盖），所以分两次请求；只传变化过的字段，
   * 避免把没动过的简介顺手清空。description 传 null 才是清空，空串会被忽略。
   */
  async updateRepo(
    owner: string,
    name: string,
    patch: { description?: string | null; homepage?: string | null; topics?: string[] },
  ) {
    const body: Record<string, unknown> = {}
    if (patch.description !== undefined) body.description = patch.description
    if (patch.homepage !== undefined) body.homepage = patch.homepage

    if (Object.keys(body).length > 0) {
      await this.request<RawRepo>(`/repos/${owner}/${name}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
    }
    if (patch.topics) {
      await this.request<{ names?: string[] }>(`/repos/${owner}/${name}/topics`, {
        method: 'PUT',
        body: JSON.stringify({ names: patch.topics }),
      })
    }
    // topics 不随 PATCH 返回，改完再取一次，避免界面与服务器不一致
    const { data, rate, scopes } = await this.request<RawRepo>(
      `/repos/${owner}/${name}`,
      {},
      { fresh: true },
    )
    return { data: normalizeRepo(data), rate, scopes }
  }

  /** 查询是否已 star。404 表示未 star，不是错误。 */
  async isStarred(owner: string, name: string): Promise<boolean> {
    try {
      await this.request<null>(`/user/starred/${owner}/${name}`)
      return true
    } catch (err) {
      if (err instanceof GitHubError && err.status === 404) return false
      throw err
    }
  }

  /**
   * star / 取消 star。
   *
   * `retryable: true` 是这里唯一该开重试的写操作：PUT 与 DELETE 对同一仓库
   * 重复执行结果相同，重发一次能救回手机上的瞬时断网。别的写操作（POST 建仓库、
   * PATCH 改设置）重发会出副作用，保持默认的不重试。
   *
   * 取消 star 时 404 也算成功：GitHub 对「本来就没 star」的仓库回 404，
   * 而用户要的结果就是「没 star」。重试恰好撞上这条时，不该把它报成
   * 「仓库不存在，或令牌无权访问」—— 那句话会让用户以为仓库出了问题。
   */
  async setStarred(owner: string, name: string, starred: boolean) {
    try {
      return await this.request<null>(
        `/user/starred/${owner}/${name}`,
        { method: starred ? 'PUT' : 'DELETE' },
        { retryable: true },
      )
    } catch (err) {
      if (!starred && err instanceof GitHubError && err.status === 404) {
        return { data: null, rate: this.rate, scopes: this.scopes, link: parseLink(null) }
      }
      throw err
    }
  }

  /**
   * 删除仓库。不可恢复，调用方必须先做二次确认。
   * 需要 delete_repo scope，缺 scope 时 GitHub 返回 403。
   */
  async deleteRepo(owner: string, name: string) {
    return this.request<null>(`/repos/${owner}/${name}`, { method: 'DELETE' })
  }

  /** 在当前账号下新建仓库。auto_init 会带一个初始提交，否则是空仓库。 */
  async createRepo(input: {
    name: string
    description?: string
    private: boolean
    autoInit?: boolean
  }) {
    const { data, rate, scopes } = await this.request<RawRepo>('/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name,
        description: input.description || null,
        private: input.private,
        auto_init: input.autoInit ?? false,
        has_issues: true,
        has_wiki: false,
      }),
    })
    return { data: normalizeRepo(data), rate, scopes }
  }

  /** 我 star 过的仓库，按 star 时间倒序。 */
  async listStarred(page = 1, perPage = 50, fresh = false) {
    const query = new URLSearchParams({
      per_page: String(perPage),
      page: String(page),
      sort: 'created',
      direction: 'desc',
    })
    const { data, rate, scopes, link } = await this.request<RawRepo[]>(
      `/user/starred?${query.toString()}`,
      {},
      { fresh },
    )
    return {
      data: requireArray<RawRepo>(data, '/user/starred').map(normalizeRepo),
      rate,
      scopes,
      link,
    }
  }

  /**
   * 仓库自述。没有 README 时返回 null 而不是抛错 —— 空仓库很正常，
   * 不该让详情页弹一个红色警告。
   */
  async readme(owner: string, name: string, fresh = false): Promise<Page<ReadmeFile | null>> {
    try {
      const res = await this.request<RawReadme>(`/repos/${owner}/${name}/readme`, {}, { fresh })
      return { data: normalizeReadme(res.data), rate: res.rate, scopes: res.scopes }
    } catch (err) {
      if (err instanceof GitHubError && err.status === 404) {
        return { data: null, rate: this.rate, scopes: this.scopes }
      }
      throw err
    }
  }

  /**
   * 按路径读一个 markdown 文件。中文版 README 走这里，
   * `GET /repos/{o}/{r}/readme` 只会给默认分支上的默认文件。
   */
  async readmeAt(owner: string, name: string, path: string): Promise<ReadmeFile | null> {
    const encoded = path.split('/').map(encodeURIComponent).join('/')
    try {
      const res = await this.request<RawReadme>(`/repos/${owner}/${name}/contents/${encoded}`)
      return normalizeReadme(res.data)
    } catch (err) {
      if (err instanceof GitHubError && (err.status === 404 || err.status === 403)) return null
      throw err
    }
  }

  /**
   * 找仓库自带的中文版 README。
   * 优先用 README 顶部「English | 简体中文」链接指向的文件（作者自己的选择），
   * 没有链接就列目录按命名习惯猜（README.zh-CN.md 那一类）。
   * 找到后直接显示，比机翻准得多，也不消耗翻译额度。
   */
  async chineseReadme(owner: string, name: string, readme: ReadmeFile): Promise<ReadmeFile | null> {
    const linked = findChineseReadmeLink(readme.text, readme.path)
    if (linked) {
      const direct = await this.readmeAt(owner, name, linked)
      if (direct) return direct
    }

    const dir = readmeDir(readme.path)
    const encoded = dir.split('/').filter(Boolean).map(encodeURIComponent).join('/')
    try {
      const res = await this.request<ContentEntry[]>(
        `/repos/${owner}/${name}/contents${encoded ? `/${encoded}` : ''}`,
      )
      const path = pickChineseReadmeFile(res.data, readme.path)
      if (!path) return null
      return await this.readmeAt(owner, name, path)
    } catch {
      return null
    }
  }

  /**
   * 搜索仓库。热门页用它代替官方 trending —— GitHub 没有 trending API，
   * 这里按「最近创建 + star 排序」取新晋热门，语义写入界面文案里。
   * sort 传 best 时不带排序参数，交给 GitHub 的相关性排序。
   */
  async searchRepos(
    q: string,
    opts: {
      page?: number
      perPage?: number
      sort?: 'best' | 'stars' | 'forks' | 'updated'
      fresh?: boolean
    } = {},
  ) {
    const sort = opts.sort ?? 'stars'
    const query = new URLSearchParams({
      q,
      per_page: String(opts.perPage ?? 30),
      page: String(opts.page ?? 1),
    })
    if (sort !== 'best') {
      query.set('sort', sort)
      query.set('order', 'desc')
    }
    const { data, rate, scopes } = await this.request<{
      total_count: number
      incomplete_results: boolean
      items: RawRepo[]
    }>(`/search/repositories?${query.toString()}`, {}, { fresh: opts.fresh })
    return {
      data: (data?.items ?? []).map(normalizeRepo),
      total: data?.total_count ?? 0,
      rate,
      scopes,
    }
  }

  /** 仓库里所有工作流。Actions 未启用时返回空数组而不是报错。 */
  async listWorkflows(owner: string, name: string, fresh = false) {
    const { data, rate, scopes } = await this.request<{ total_count: number; workflows: Workflow[] }>(
      `/repos/${owner}/${name}/actions/workflows?per_page=100`,
      {},
      { fresh },
    )
    return { data: data?.workflows ?? [], rate, scopes }
  }

  /** 启用或停用工作流。停用只是禁止触发，文件本身不动。 */
  async setWorkflowEnabled(owner: string, name: string, id: number, enabled: boolean) {
    return this.request<null>(
      `/repos/${owner}/${name}/actions/workflows/${id}/${enabled ? 'enable' : 'disable'}`,
      { method: 'PUT' },
    )
  }

  /**
   * 手动触发 workflow_dispatch。GitHub 立即返回 204，真正的运行是异步的，
   * 所以调用方要提示「已进入队列」而不是「已完成」。
   */
  async dispatchWorkflow(
    owner: string,
    name: string,
    id: number,
    ref: string,
    inputs?: Record<string, string>,
  ) {
    return this.request<null>(`/repos/${owner}/${name}/actions/workflows/${id}/dispatches`, {
      method: 'POST',
      body: JSON.stringify(inputs ? { ref, inputs } : { ref }),
    })
  }

  /** 最近运行记录，可按工作流或分支过滤。 */
  async listRuns(
    owner: string,
    name: string,
    opts: { workflowId?: number; branch?: string; perPage?: number; fresh?: boolean } = {},
  ) {
    const query = new URLSearchParams({ per_page: String(opts.perPage ?? 20) })
    if (opts.branch) query.set('branch', opts.branch)
    const base =
      opts.workflowId != null
        ? `/repos/${owner}/${name}/actions/workflows/${opts.workflowId}/runs`
        : `/repos/${owner}/${name}/actions/runs`
    const { data, rate, scopes } = await this.request<{ total_count: number; workflow_runs: WorkflowRun[] }>(
      `${base}?${query.toString()}`,
      {},
      { fresh: opts.fresh },
    )
    return { data: data?.workflow_runs ?? [], rate, scopes }
  }

  async listJobs(owner: string, name: string, runId: number, fresh = false) {
    const { data, rate, scopes } = await this.request<{ total_count: number; jobs: WorkflowJob[] }>(
      `/repos/${owner}/${name}/actions/runs/${runId}/jobs?per_page=30`,
      {},
      { fresh },
    )
    return { data: data?.jobs ?? [], rate, scopes }
  }

  async cancelRun(owner: string, name: string, runId: number) {
    return this.request<null>(`/repos/${owner}/${name}/actions/runs/${runId}/cancel`, { method: 'POST' })
  }

  async rerunRun(owner: string, name: string, runId: number) {
    return this.request<null>(`/repos/${owner}/${name}/actions/runs/${runId}/rerun`, { method: 'POST' })
  }

  async listReleases(owner: string, name: string, page = 1, perPage = 20, fresh = false) {
    const query = new URLSearchParams({ per_page: String(perPage), page: String(page) })
    const { data, rate, scopes } = await this.request<Release[]>(
      `/repos/${owner}/${name}/releases?${query.toString()}`,
      {},
      { fresh },
    )
    return { data: requireArray<Release>(data, '/releases'), rate, scopes }
  }

  /** 新建发行版。tag 不存在时 GitHub 会按 target_commitish 创建标签。 */
  async createRelease(
    owner: string,
    name: string,
    input: { tag: string; title?: string; body?: string; prerelease?: boolean; draft?: boolean; target?: string },
  ) {
    const { data, rate, scopes } = await this.request<Release>(`/repos/${owner}/${name}/releases`, {
      method: 'POST',
      body: JSON.stringify({
        tag_name: input.tag,
        name: input.title || input.tag,
        body: input.body ?? '',
        draft: input.draft ?? false,
        prerelease: input.prerelease ?? false,
        ...(input.target ? { target_commitish: input.target } : {}),
      }),
    })
    return { data, rate, scopes }
  }

  async deleteRelease(owner: string, name: string, id: number) {
    return this.request<null>(`/repos/${owner}/${name}/releases/${id}`, { method: 'DELETE' })
  }

  async listForks(owner: string, name: string, page = 1, perPage = 30, fresh = false) {
    const query = new URLSearchParams({ per_page: String(perPage), page: String(page), sort: 'newest' })
    const { data, rate, scopes, link } = await this.request<RawRepo[]>(
      `/repos/${owner}/${name}/forks?${query.toString()}`,
      {},
      { fresh },
    )
    return {
      data: requireArray<RawRepo>(data, '/forks').map((r) => normalizeRepo(r) as Fork),
      rate,
      scopes,
      link,
    }
  }

  /** 复刻到当前账号。GitHub 返回 202，复刻是后台队列任务。 */
  async createFork(owner: string, name: string) {
    const { data, rate, scopes } = await this.request<RawRepo>(`/repos/${owner}/${name}/forks`, {
      method: 'POST',
      body: JSON.stringify({}),
    })
    return { data: data ? (normalizeRepo(data) as Fork) : null, rate, scopes }
  }

  /**
   * 把 fork 的某个分支与上游同步。
   *
   * GitHub 只接受 fork 里「要更新」的分支名，上游对应分支由 GitHub 自动匹配，
   * 所以这里不传上游 owner/分支。能快进就直接快进，不能时会做一次 merge；
   * 有冲突返回 409，其它原因 422，错误由 describeError 翻译。
   */
  async mergeUpstream(owner: string, name: string, branch: string) {
    const { data, rate, scopes } = await this.request<MergeUpstreamResult>(
      `/repos/${owner}/${name}/merge-upstream`,
      { method: 'POST', body: JSON.stringify({ branch }) },
    )
    return { data: data ?? null, rate, scopes }
  }

  /**
   * 把某个分支快进到给定提交（PATCH git refs）。
   *
   * 永远 force:false：只允许快进，不能强推覆盖已有提交。目标分支名里的 `/`
   * 作为路径需要逐段编码并保留斜杠 —— 整段 encode 成 %2F 会 404。
   * 非快进/受保护/权限不足时把 GitHub 原文翻成可照着办的中文。
   */
  async fastForwardBranch(owner: string, name: string, branch: string, sha: string) {
    const encBranch = branch.split('/').map(encodeURIComponent).join('/')
    try {
      const { data, rate, scopes } = await this.request<{ object?: { sha?: string } }>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/git/refs/heads/${encBranch}`,
        { method: 'PATCH', body: JSON.stringify({ sha, force: false }) },
      )
      return { data: data ?? null, rate, scopes }
    } catch (err) {
      const gh = err as GitHubError
      const raw = ((gh.body as { message?: string } | undefined)?.message ?? '').trim()
      if (!raw) throw err
      const msg = describeBranchUpdateError(raw)
      if (msg === raw) throw err
      throw new GitHubError(msg, gh.status ?? 400, gh.body)
    }
  }

  /**
   * 把给定分支（或 sha）合并进目标分支。
   * 没有强制合并：只做普通合并；409 冲突与 422 失败由 describeError 翻译。
   */
  async mergeBranch(owner: string, name: string, base: string, head: string, message?: string) {
    const { data, rate, scopes } = await this.request<{ sha?: string; message?: string }>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/merges`,
      {
        method: 'POST',
        body: JSON.stringify({
          base,
          head,
          ...(message ? { commit_message: message } : {}),
        }),
      },
    )
    return { data: data ?? null, rate, scopes }
  }

  /**
   * 谁 star 了这个仓库。
   *
   * 这个端点**必须带令牌**：未认证访问直接 401（GitHub 2024 年起收紧的），
   * 不是「配额少」而是「不让看」。所以调用方要把 401 当成正常分支处理。
   */
  async listStargazers(owner: string, name: string, page = 1, perPage = 40) {
    const query = new URLSearchParams({ per_page: String(perPage), page: String(page) })
    const { data, rate, scopes, link } = await this.request<Stargazer[]>(
      `/repos/${owner}/${name}/stargazers?${query.toString()}`,
      {},
      { fresh: true },
    )
    return { data: requireArray<Stargazer>(data, '/stargazers'), rate, scopes, link }
  }

  /**
   * 把 fork 和自己比一比：落后上游多少、领先多少。
   *
   * `basehead` 用 `上游owner:分支...自己:分支`。分支名里的 `/` 会被路径解析吞掉，
   * 所以逐段编码；冒号本身不能编码（GitHub 靠它分隔）。
   */
  async compareUpstream(
    owner: string,
    name: string,
    baseOwner: string,
    baseBranch: string,
    headBranch: string,
    fresh = true,
  ) {
    const enc = (s: string) => s.split(':').map(encodeURIComponent).join(':')
    const basehead = enc(`${baseOwner}:${baseBranch}...${owner}:${headBranch}`)
    const { data, rate, scopes } = await this.request<CompareResult>(
      `/repos/${owner}/${name}/compare/${basehead}`,
      {},
      { fresh },
    )
    return { data, rate, scopes }
  }

  /**
   * 同一个仓库里任意两个 ref 的对比（分支、标签都能比）。
   *
   * 分支名里的 `/` 如果整段 encode 会变成 `%2F`，GitHub 的路径解析认不出；
   * 逐段编码、保留斜杠才对。`...` 分隔符必须原样留着。
   */
  async compareRefs(owner: string, name: string, base: string, head: string) {
    const encRef = (s: string) => s.split('/').map(encodeURIComponent).join('/')
    const { data, rate, scopes } = await this.request<CompareResult>(
      `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/compare/${encRef(base)}...${encRef(head)}`,
      {},
      { fresh: true },
    )
    return { data, rate, scopes }
  }

  /**
   * 上游的最新正式发行版。
   *
   * 没有发过版（或只有草稿 / 预发布）时 GitHub 返回 404，这不是错误，
   * 是「没有」。所以这里吞掉 404 返回 null，其余错误照抛。
   */
  async latestRelease(owner: string, name: string) {
    try {
      const { data, rate } = await this.request<Release>(
        `/repos/${owner}/${name}/releases/latest`,
        {},
        {},
      )
      return { data: data ?? null, rate }
    } catch (err) {
      const e = err as { status?: number }
      if (e.status === 404) return { data: null, rate: this.rate }
      throw err
    }
  }

  /**
   * 各语言的字节数，用来画占比条。
   *
   * 返回的是 `{ TypeScript: 120345, CSS: 800 }` 这种原始字节，不是百分比 ——
   * 百分比要按「排在前几门、剩下的合并成其它」重算，放界面侧算更灵活。
   * 这个端点按仓库算一次要扫全树，但结果几乎不变，缓存五分钟。
   */
  async languages(owner: string, name: string) {
    const { data, rate } = await this.request<Record<string, number>>(
      `/repos/${owner}/${name}/languages`,
      {},
      {},
    )
    return { data: data ?? {}, rate }
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return { message: text.slice(0, 200) }
  }
}
