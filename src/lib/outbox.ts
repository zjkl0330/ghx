/**
 * 离线发件箱（outbox）：断网时先记下来，联网后按顺序补发。
 *
 * GitHub 没有「离线排队」接口，全在本机：状态按账号分开落 KV，
 * 只负责「该发什么、现在能不能发、发失败了怎么办」这些纯逻辑；
 * 真正发请求由调用方完成（通知页的 flushOutbox 就是一份接线示例）。
 *
 * 两条底线：
 *   1. 同一次点击不要排两次（非幂等的 request 按 tag + 方法 + 路径 + 内容去重）；
 *   2. 可能已经到达、但没有回包的操作，标成 uncertain 交给用户决定 ——
 *      发两次的后果（重复评论 / 重复合并）比漏发更糟。
 */

import type { KV } from './storage'

export const OUTBOX_MAX = 100
export const GUEST_OUTBOX_ID = 'anon'
/** 同一账号连续失败时最多挂起多久（毫秒） */
export const OUTBOX_MAX_PAUSE = 2 * 3600_000
/** 服务端错误最多自动试几次，之后交给用户重试或丢弃 */
export const OUTBOX_MAX_ATTEMPTS = 6

export type OutboxKind = 'read' | 'done' | 'comment' | 'close' | 'reopen' | 'request'

const KINDS: OutboxKind[] = ['read', 'done', 'comment', 'close', 'reopen', 'request']

export interface OutboxItem {
  id: string
  kind: OutboxKind
  /** 通知线程 id */
  threadId?: string
  /** owner/repo */
  repository?: string
  number?: number
  isPullRequest?: boolean
  /** 评论正文 */
  body?: string
  createdAt: number
  notBefore: number
  /** 可能已到达但没收到回包；非幂等且 uncertain 时不自动重发 */
  uncertain: boolean
  /** 被永久拒绝的原因；用户重试或丢弃前不再自动发 */
  error: string | null
  /** request 类：原始写请求 */
  method?: string
  path?: string
  /** GitHub 幂等？POST 评论 / 合并 / 新建一律不是 */
  idempotent: boolean
  /** 归并标记，形如 `merge:owner/repo#12` */
  tag?: string
  /** null 表示登录态未知 */
  account?: string | null
  /** 令牌被拒：重新登录后继续 */
  signIn: boolean
  attempts: number
}

/** 新建一条时要给的东西（其余字段由 addOutbox 补齐） */
export interface OutboxDraft {
  kind: OutboxKind
  threadId?: string
  repository?: string
  number?: number
  isPullRequest?: boolean
  body?: string
  method?: string
  path?: string
  idempotent?: boolean
  tag?: string
  account?: string | null
  /** 想推迟多久再发 */
  delayMs?: number
}

let seq = 0

function nextId(now: number): string {
  seq += 1
  return `ob-${now}-${seq}`
}

export function outboxKey(tokenId: string): string {
  return `ghx.outbox.v1.${tokenId || GUEST_OUTBOX_ID}`
}

/** 这个操作可能已经到达且查不回来（评论、非幂等请求） */
export function onceOf(item: Pick<OutboxItem, 'kind' | 'idempotent'>): boolean {
  return item.kind === 'comment' || (item.kind === 'request' && !item.idempotent)
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function optStr(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined
}

function numOr(v: unknown, d: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : d
}

/** 解析落盘的那份：形状不对的整项丢掉，同 id 只留第一条 */
export function parseOutbox(raw: string | null): OutboxItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: OutboxItem[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const o = item as Record<string, unknown>
      const id = str(o.id).trim()
      const kind = o.kind as OutboxKind
      if (!id || seen.has(id) || !KINDS.includes(kind)) continue
      seen.add(id)
      const createdAt = numOr(o.createdAt, 0)
      // 可选字段只在真的有值时挂上：空字段也写进去会让「存取一致」的比较全是噪声
      const rec: OutboxItem = {
        id,
        kind,
        createdAt,
        notBefore: numOr(o.notBefore, createdAt),
        uncertain: o.uncertain === true,
        error: typeof o.error === 'string' && o.error ? o.error : null,
        idempotent: o.idempotent !== false,
        account: typeof o.account === 'string' ? o.account : null,
        signIn: o.signIn === true,
        attempts: Math.max(0, Math.floor(numOr(o.attempts, 0))),
      }
      // 只有真的是 PR 才写这个字段：写成 false 会让「存进去再读回来」多一层噪声
      if (o.isPullRequest === true) rec.isPullRequest = true
      const threadId = optStr(o.threadId)
      if (threadId) rec.threadId = threadId
      const repository = optStr(o.repository)
      if (repository) rec.repository = repository
      if (typeof o.number === 'number') rec.number = o.number
      if (typeof o.body === 'string') rec.body = o.body
      const method = optStr(o.method)
      if (method) rec.method = method
      const path = optStr(o.path)
      if (path) rec.path = path
      const tag = optStr(o.tag)
      if (tag) rec.tag = tag
      out.push(rec)
      if (out.length >= OUTBOX_MAX) break
    }
    return out
  } catch {
    return []
  }
}

/**
 * 排一条。
 *
 * 同一次点击重复排：非幂等 request 且带 tag 时，按 tag/方法/路径/正文/账号
 * 在未失败的项目里找一份一样的，找到就原样返回。
 */
export function addOutbox(
  list: OutboxItem[],
  draft: OutboxDraft,
  now: number,
  account: string | null | undefined = draft.account ?? null,
): { list: OutboxItem[]; item: OutboxItem; deduped: boolean } {
  const idempotent = draft.idempotent !== false
  const owner = account ?? null
  if (draft.kind === 'request' && !idempotent && draft.tag) {
    const hit = list.find(
      (it) =>
        it.error == null &&
        it.tag === draft.tag &&
        it.method === draft.method &&
        it.path === draft.path &&
        it.body === draft.body &&
        (it.account ?? null) === owner,
    )
    if (hit) return { list, item: hit, deduped: true }
  }
  const item: OutboxItem = {
    id: nextId(now),
    kind: draft.kind,
    threadId: draft.threadId,
    repository: draft.repository,
    number: draft.number,
    isPullRequest: draft.isPullRequest === true,
    body: draft.body,
    createdAt: now,
    notBefore: now + Math.max(0, draft.delayMs ?? 0),
    uncertain: false,
    error: null,
    method: draft.method,
    path: draft.path,
    idempotent,
    tag: draft.tag,
    account: owner,
    signIn: false,
    attempts: 0,
  }
  return { list: [...list, item].slice(-OUTBOX_MAX), item, deduped: false }
}

/** 5s、10s、20s… 封顶 10 分钟 */
export function backoffMs(attempts: number): number {
  const n = Math.min(7, Math.max(0, Math.floor(attempts)))
  return Math.min(5000 << n, 10 * 60_000)
}

/**
 * 什么时候可以发。
 *
 * 手机时钟被往回拨过时（createdAt 比现在还晚一分钟以上），不跟着等到点；
 * 账号级的临时挂起只在「还没过去」时生效。
 */
export function dueAt(item: OutboxItem, now: number, pauseUntil: number | null = null): number {
  const planned = item.createdAt > now + 60_000 ? now : item.notBefore
  const pause = pauseUntil != null && pauseUntil < now + OUTBOX_MAX_PAUSE ? pauseUntil : 0
  return Math.max(planned, pause)
}

/** 下一条该发的：没有 error、按时到点，按 createdAt 最早的先发 */
export function nextDue(
  list: OutboxItem[],
  now: number,
  pauses: Record<string, number> = {},
): OutboxItem | null {
  let best: OutboxItem | null = null
  let bestDue = Infinity
  for (const it of list) {
    if (it.error != null) continue
    // 可能已经发出、又查不回来的（评论 / 非幂等请求）不自动重发，等用户确认
    if (it.uncertain && onceOf(it)) continue
    const due = dueAt(it, now, pauses[it.account ?? ''] ?? null)
    if (due > now) continue
    if (due < bestDue || (due === bestDue && best && it.createdAt < best.createdAt)) {
      best = it
      bestDue = due
    }
  }
  return best
}

/**
 * 发之前先把可能查不回来的操作标成 uncertain —— 落盘要在第一个字节出去之前，
 * 进程随时可能死在这之后。
 */
export function markSending(list: OutboxItem[], id: string): OutboxItem[] {
  return list.map((it) => (it.id === id && onceOf(it) && !it.uncertain ? { ...it, uncertain: true } : it))
}

export interface OutboxFailure {
  kind: 'signin' | 'retry' | 'refuse' | 'unclear'
  message: string
  /** 限流重置时刻 */
  pauseUntil?: number
}

/** 把一次失败的响应归个类：哪些该重试、哪些该交给用户 */
export function classifyOutboxError(err: unknown): OutboxFailure {
  const status = (err as { status?: number })?.status ?? 0
  const message = (err as Error)?.message || `HTTP ${status || '?'}`
  if (status === 401) return { kind: 'signin', message }
  if (status === 429 || status === 403) {
    const resetAt = (err as { resetAt?: number })?.resetAt
    return { kind: 'retry', message, pauseUntil: resetAt }
  }
  if (status >= 500) return { kind: 'retry', message }
  if (status === 0) {
    // 网络层失败：没拿到回包，不确定请求到没到
    return { kind: 'unclear', message }
  }
  return { kind: 'refuse', message }
}

/**
 * 处理一次失败：改状态、算退避。
 * `retry` 时 attempts+1 并设 notBefore；`signin` 打上标记；其余写 error 等用户处理。
 */
export function failOutboxItem(
  list: OutboxItem[],
  id: string,
  failure: OutboxFailure,
  now: number,
): OutboxItem[] {
  return list.map((it) => {
    if (it.id !== id) return it
    if (failure.kind === 'retry') {
      const attempts = it.attempts + 1
      // 5xx / 限流是明确没被处理：把发之前打的 uncertain 撤回，否则之后永远不会自动重试
      if (attempts >= OUTBOX_MAX_ATTEMPTS) {
        return { ...it, attempts, error: failure.message, uncertain: false }
      }
      const wait = failure.pauseUntil != null ? Math.max(1000, failure.pauseUntil - now) : backoffMs(attempts - 1)
      return { ...it, attempts, notBefore: now + wait, uncertain: false }
    }
    if (failure.kind === 'signin') {
      return { ...it, error: failure.message, signIn: true, uncertain: false }
    }
    // unclear 且操作是幂等的：可以自动重试；否则停在这等用户
    if (failure.kind === 'unclear' && it.idempotent && !onceOf(it)) {
      const attempts = it.attempts + 1
      if (attempts >= OUTBOX_MAX_ATTEMPTS) return { ...it, attempts, error: failure.message }
      return { ...it, attempts, notBefore: now + backoffMs(attempts - 1), uncertain: false }
    }
    if (failure.kind === 'unclear') {
      // 可能已到达：保持 uncertain 等人确认，但别让它立刻再发（否则会死循环打网络）
      const attempts = it.attempts + 1
      return { ...it, uncertain: true, attempts, notBefore: now + backoffMs(attempts - 1) }
    }
    return { ...it, error: failure.message, uncertain: false }
  })
}

/** 用户决定重试：清掉 error / signIn / attempts，notBefore 拉回现在 */
export function retryOutboxItem(list: OutboxItem[], id: string, now: number): OutboxItem[] {
  return list.map((it) =>
    it.id === id
      ? {
          ...it,
          error: null,
          signIn: false,
          attempts: 0,
          notBefore: now,
          // 用户已确认可以重发（不确定的那条他看过提示）
          uncertain: false,
        }
      : it,
  )
}

export function discardOutboxItem(list: OutboxItem[], id: string): OutboxItem[] {
  return list.filter((it) => it.id !== id)
}

/** 再等一段时间（用户主动按住 / 断网恢复前的冷却） */
export function holdOutbox(
  list: OutboxItem[],
  ids: Set<string>,
  now: number,
  delayMs: number,
): OutboxItem[] {
  return list.map((it) =>
    ids.has(it.id) && it.error == null ? { ...it, notBefore: now + Math.max(0, delayMs) } : it,
  )
}

/** 当前能不能换账号：还有登录态未知的项就别换，否则可能用新账号的名字发出去 */
export function canSwitchOutbox(list: OutboxItem[]): boolean {
  return list.every((it) => it.account != null)
}

/** 登录态未知的项认领到当前账号 */
export function adoptOutbox(list: OutboxItem[], login: string): OutboxItem[] {
  return list.map((it) => (it.account == null ? { ...it, account: login } : it))
}

/** 重新登录成功：把这个账号的 signIn 项解开 */
export function resumeOutbox(list: OutboxItem[], login: string, now: number): OutboxItem[] {
  return list.map((it) =>
    it.signIn && (it.account ?? login) === login
      ? { ...it, error: null, signIn: false, account: login, attempts: 0, notBefore: now }
      : it,
  )
}

/** 清掉某个账号的（不传就是全部） */
export function clearOutboxItems(list: OutboxItem[], login?: string): OutboxItem[] {
  if (!login) return []
  return list.filter((it) => it.account != null && it.account !== login)
}

/** 一行中文说明，给待发列表与通知用 */
export function describeOutbox(item: OutboxItem): string {
  const n = item.number != null ? `#${item.number}` : ''
  switch (item.kind) {
    case 'read':
      return '标记通知已读'
    case 'done':
      return '标记通知完成'
    case 'comment':
      return `评论 ${item.repository ?? ''}${n}`.trim()
    case 'close':
      return `${item.isPullRequest ? '关闭 PR' : '关闭 issue'} ${n}`.trim()
    case 'reopen':
      return `${item.isPullRequest ? '重新打开 PR' : '重新打开 issue'} ${n}`.trim()
    case 'request':
      return item.method && item.path ? `${item.method} ${item.path}` : '提交更改'
  }
}

/** 列表里待发的条目（error 非空的是「失败待处理」） */
export function pendingOutbox(list: OutboxItem[]): OutboxItem[] {
  return list.filter((it) => it.error == null)
}

export function failedOutbox(list: OutboxItem[]): OutboxItem[] {
  return list.filter((it) => it.error != null)
}

/* ------------------------------ 读写设备存储 ------------------------------ */

const memory = new Map<string, OutboxItem[]>()

export function peekOutbox(tokenId: string): OutboxItem[] | null {
  return memory.get(outboxKey(tokenId)) ?? null
}

export async function loadOutbox(kv: KV | null, tokenId: string): Promise<OutboxItem[]> {
  const key = outboxKey(tokenId)
  const hit = memory.get(key)
  if (hit) return hit
  if (!kv) return []
  try {
    const parsed = parseOutbox(await kv.get(key))
    memory.set(key, parsed)
    return parsed
  } catch {
    return []
  }
}

export async function saveOutbox(kv: KV | null, tokenId: string, list: OutboxItem[]): Promise<void> {
  const key = outboxKey(tokenId)
  memory.set(key, list)
  if (!kv) return
  try {
    await kv.set(key, JSON.stringify(list))
  } catch {
    /* 存不下只影响下次启动，本轮界面用内存那份 */
  }
}

/** 换号 / 登出时调用：内存里那份属于上一个账号 */
export function clearOutboxMemory(): void {
  memory.clear()
}

/** 删号时调用：连同该账号落盘的那份一起删掉 */
export async function clearOutbox(kv: KV | null, tokenId: string): Promise<void> {
  const key = outboxKey(tokenId)
  memory.delete(key)
  if (!kv) return
  try {
    await kv.remove(key)
  } catch {
    /* 删不掉不影响主流程 */
  }
}
