/**
 * 令牌优先级。
 *
 * 保险库一直按导入顺序排，启动时直接激活第一条 —— 多账号用户每次冷启动都被
 * 踢回最早导入的那个，想用常用的那个得手动切一次。账号面板又把当前账号置顶，
 * 于是「列表顺序」在三个地方各说各话。
 *
 * 这里给出一条明确规则：
 *
 *   顺序 = 用户排的优先级，第一个可用者就是默认令牌。
 *
 * 纯函数，不碰存储与 React；存储读写单独放在文件末尾，方便单测直接喂数组。
 */

import { classifyExpiry } from './tokens'
import type { KV } from './storage'
import type { TokenRecord } from './types'

export const TOKEN_ORDER_KEY = 'ghx.acct.order'

/**
 * 把顺序对齐到当前令牌集合。
 *
 * 令牌会被删、会从备份恢复，存下来的 id 列表不可能永远和 records 一致。
 * 规则：顺序里仍存在的 id 按原序保留，没出现过的追加到末尾 —— 新导入的令牌
 * 排在最后一位，不会因为加了一个小号就把常用账号挤下去。
 */
export function normalizeOrder(order: readonly string[], ids: readonly string[]): string[] {
  const alive = new Set(ids)
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of order) {
    if (!alive.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

/** 上移 / 下移一位。越界或找不到时原样返回新数组，调用方比对内容判断有没有变。 */
export function moveToken(order: readonly string[], id: string, delta: -1 | 1): string[] {
  const i = order.indexOf(id)
  if (i < 0) return [...order]
  const j = i + delta
  if (j < 0 || j >= order.length) return [...order]
  const next = [...order]
  next[i] = order[j]
  next[j] = order[i]
  return next
}

/** 直接提到第一位，等价于「设为默认」 */
export function raiseToken(order: readonly string[], id: string): string[] {
  const i = order.indexOf(id)
  if (i <= 0) return [...order]
  return [id, ...order.slice(0, i), ...order.slice(i + 1)]
}

/** 按优先级把记录排好；顺序里缺的 id 由 normalizeOrder 补到末尾，不会丢记录 */
export function orderRecords(records: readonly TokenRecord[], order: readonly string[]): TokenRecord[] {
  const byId = new Map(records.map((r) => [r.id, r]))
  return normalizeOrder(
    order,
    records.map((r) => r.id),
  )
    .map((id) => byId.get(id))
    .filter((r): r is TokenRecord => !!r)
}

/**
 * 这枚令牌能不能当默认用。
 *
 * 只排除「确定不能用」的两种：校验已判失效、或过期时间已过。
 * `unknown`（还没校验过）与 `expiring`（快到期但还有效）都算可用 ——
 * 没校验过不代表不能用，把新导入的令牌一律跳过反而会让人以为没生效。
 */
export function isUsableToken(
  rec: Pick<TokenRecord, 'lastStatus' | 'expiresAt'>,
  now: number = Date.now(),
): boolean {
  if (rec.lastStatus === 'invalid' || rec.lastStatus === 'expired') return false
  return classifyExpiry(rec.expiresAt, now) !== 'expired'
}

export interface DefaultPick {
  record: TokenRecord
  /** 排在它前面、因失效或过期被跳过的令牌 */
  skipped: TokenRecord[]
  /** 全部不可用，record 只是兜底的第一条；界面应提示用户去检查令牌 */
  allUnusable: boolean
}

/**
 * 选默认令牌：按优先级找第一个可用的。
 *
 * 一个都不剩时仍然返回第一条 —— 有令牌总比空列表强，调用方据此提示
 * 「N 个令牌都已失效」，而不是让应用停在没有账号的状态。
 */
export function pickDefaultToken(
  records: readonly TokenRecord[],
  order: readonly string[],
  now: number = Date.now(),
): DefaultPick | null {
  if (records.length === 0) return null
  const seq = orderRecords(records, order)
  const skipped: TokenRecord[] = []
  for (const rec of seq) {
    if (isUsableToken(rec, now)) return { record: rec, skipped, allUnusable: false }
    skipped.push(rec)
  }
  return { record: seq[0], skipped: [], allUnusable: true }
}

/** 跳过的令牌压成一句提示；没跳过就返回空串，调用方别弹无意义的 toast */
export function skippedNotice(pick: DefaultPick | null): string {
  if (!pick || pick.allUnusable) return ''
  if (pick.skipped.length === 0) return ''
  const names = pick.skipped.map((r) => r.name).join('、')
  return `${names} 已失效，改用 ${pick.record.name}`
}

/* ── 存储 ─────────────────────────────────────────────────────── */

/**
 * 只认字符串数组；坏数据一律当没存过。
 * 顺序是纯 id 列表，不含任何令牌内容，损坏也只影响默认选中谁。
 */
export function parseOrder(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const v = JSON.parse(raw) as unknown
    if (!Array.isArray(v)) return []
    return v.filter((x): x is string => typeof x === 'string' && x.length > 0).slice(0, 200)
  } catch {
    return []
  }
}

export async function readTokenOrder(kv: KV | null): Promise<string[]> {
  if (!kv) return []
  try {
    return parseOrder(await kv.get(TOKEN_ORDER_KEY))
  } catch {
    return []
  }
}

export async function writeTokenOrder(kv: KV | null, order: readonly string[]): Promise<void> {
  if (!kv) return
  try {
    await kv.set(TOKEN_ORDER_KEY, JSON.stringify(order))
  } catch {
    /* 存不下就维持本次会话里的顺序 */
  }
}
