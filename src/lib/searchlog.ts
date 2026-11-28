/**
 * 搜索记录（最近搜过的关键词）。
 *
 * 只记「真的搜过」的那一下：按回车，或者从结果里点开了一个仓库 ——
 * 那种行为说明这次关键词是有效的。不记输入过程中的中间态
 * （"l" → "lo" → "loc"），否则八条记录会被同一个词的前缀占满。
 *
 * 按令牌分开存。搜索本身是公开行为，但多账号共用一份记录时，
 * A 搜过的东西出现在 B 的框下面，感觉就是串号。
 */

import type { KV } from './storage'

/** 最多留几条，再多就把列表撑成一条长龙 */
export const SEARCH_LOG_MAX = 8

/** 单条上限：GitHub 的搜索框也吃不下更长的串，超了按截断处理 */
export const SEARCH_LOG_MAX_LEN = 80

export const GUEST_LOG_ID = 'anon'

export function searchLogKey(tokenId: string): string {
  return `ghx.searchlog.v1.${tokenId || GUEST_LOG_ID}`
}

/** 解析落盘的那份：只要字符串数组，其它一律当空 */
export function parseSearchLog(raw: string | null): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: string[] = []
    for (const item of parsed) {
      if (typeof item !== 'string') continue
      const kw = item.trim()
      if (!kw) continue
      if (out.some((x) => x.toLowerCase() === kw.toLowerCase())) continue
      out.push(kw.slice(0, SEARCH_LOG_MAX_LEN))
      if (out.length >= SEARCH_LOG_MAX) break
    }
    return out
  } catch {
    return []
  }
}

/**
 * 压一条进列表：去重（不区分大小写，保留这次的写法）、置顶、截断到上限。
 * 返回新数组，不改入参。
 */
export function pushSearchLog(list: string[], keyword: string, max = SEARCH_LOG_MAX): string[] {
  const kw = keyword.trim().slice(0, SEARCH_LOG_MAX_LEN)
  if (!kw) return list.slice(0, max)
  const lower = kw.toLowerCase()
  const rest = list.filter((x) => x.toLowerCase() !== lower)
  return [kw, ...rest].slice(0, max)
}

/* ------------------------------ 读写设备存储 ------------------------------ */

const memory = new Map<string, string[]>()

export function peekSearchLog(tokenId: string): string[] | null {
  return memory.get(searchLogKey(tokenId)) ?? null
}

export async function loadSearchLog(kv: KV | null, tokenId: string): Promise<string[]> {
  const hit = peekSearchLog(tokenId)
  if (hit) return hit
  if (!kv) return []
  try {
    const list = parseSearchLog(await kv.get(searchLogKey(tokenId)))
    memory.set(searchLogKey(tokenId), list)
    return list
  } catch {
    return []
  }
}

export async function saveSearchLog(kv: KV | null, tokenId: string, list: string[]): Promise<void> {
  memory.set(searchLogKey(tokenId), list)
  if (!kv) return
  try {
    await kv.set(searchLogKey(tokenId), JSON.stringify(list))
  } catch {
    /* 记不住不影响搜索本身，内存里那份还在 */
  }
}

/** 记一条并返回更新后的列表（界面直接拿它渲染） */
export async function rememberSearch(
  kv: KV | null,
  tokenId: string,
  keyword: string,
): Promise<string[]> {
  const cur = await loadSearchLog(kv, tokenId)
  const next = pushSearchLog(cur, keyword)
  await saveSearchLog(kv, tokenId, next)
  return next
}

export async function clearSearchLog(kv: KV | null, tokenId: string): Promise<void> {
  memory.set(searchLogKey(tokenId), [])
  if (!kv) return
  try {
    await kv.remove(searchLogKey(tokenId))
  } catch {
    /* 清不掉就下次覆盖 */
  }
}

/** 换号 / 登出时调用：内存里那份属于上一个账号 */
export function clearSearchLogMemory(): void {
  memory.clear()
}
