/**
 * 保存的搜索（跨设备保留的「常用搜法」）。
 *
 * 搜索记录（searchlog.ts）是最近搜过的关键词，会被新搜索挤掉；
 * 这里存的是用户主动收藏的「关键词 + 类别 + 排序」，不参与淘汰，
 * 上限 20 条，重复保存同一组条件只刷新位置。
 *
 * 按令牌分开存，切换账号不串。
 */

import type { KV } from './storage'

export const SAVED_SEARCH_MAX = 20
export const SAVED_SEARCH_MAX_LEN = 80
export const GUEST_SAVED_ID = 'anon'

export interface SavedSearch {
  /** 稳定 id：重命名与删除靠它定位 */
  id: string
  /** 关键词原文（保留大小写与限定符） */
  term: string
  /** 搜索类别，对应 SEARCH_KINDS 的 key */
  kind: string
  /** 仓库类别的排序方式，其它类别可省略 */
  sort?: string
  /** 保存时间（毫秒），用于展示与排序 */
  at: number
}

export function savedSearchKey(tokenId: string): string {
  return `ghx.savedsearch.v1.${tokenId || GUEST_SAVED_ID}`
}

/** 同一组条件（类别 + 关键词，不看大小写）算一条 */
export function searchSignature(kind: string, term: string): string {
  return `${kind}:${term.trim().toLowerCase()}`
}

let seq = 0
function nextId(): string {
  seq += 1
  return `s${Date.now().toString(36)}${seq.toString(36)}`
}

function cleanTerm(term: string): string {
  return term.trim().slice(0, SAVED_SEARCH_MAX_LEN)
}

/** 解析落盘的那份：形状不对就丢掉，去重保留首次出现，截断到上限 */
export function parseSavedSearches(raw: string | null): SavedSearch[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: SavedSearch[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const term = typeof obj.term === 'string' ? cleanTerm(obj.term) : ''
      const kind = typeof obj.kind === 'string' && obj.kind ? obj.kind : 'repos'
      if (!term) continue
      const sig = searchSignature(kind, term)
      if (seen.has(sig)) continue
      seen.add(sig)
      const sort = typeof obj.sort === 'string' && obj.sort ? obj.sort : undefined
      const id = typeof obj.id === 'string' && obj.id ? obj.id : nextId()
      const at = typeof obj.at === 'number' && Number.isFinite(obj.at) ? obj.at : 0
      out.push({ id, term, kind, sort, at })
      if (out.length >= SAVED_SEARCH_MAX) break
    }
    return out
  } catch {
    return []
  }
}

/** 找出已保存的同条件条目 */
export function findSavedSearch(
  list: SavedSearch[],
  kind: string,
  term: string,
): SavedSearch | null {
  const sig = searchSignature(kind, term)
  return list.find((s) => searchSignature(s.kind, s.term) === sig) ?? null
}

/**
 * 保存一条：同条件已存在时沿用旧 id 并置顶（相当于刷新时间）。
 * 返回新数组，不改入参。
 */
export function addSavedSearch(
  list: SavedSearch[],
  input: { term: string; kind: string; sort?: string; at?: number },
  max = SAVED_SEARCH_MAX,
): SavedSearch[] {
  const term = cleanTerm(input.term)
  if (!term) return list.slice(0, max)
  const kind = input.kind || 'repos'
  const sort = kind === 'repos' && input.sort ? input.sort : undefined
  const sig = searchSignature(kind, term)
  const prev = list.find((s) => searchSignature(s.kind, s.term) === sig)
  const entry: SavedSearch = {
    id: prev?.id ?? nextId(),
    term,
    kind,
    sort,
    at: input.at ?? Date.now(),
  }
  return [entry, ...list.filter((s) => searchSignature(s.kind, s.term) !== sig)].slice(0, max)
}

export function removeSavedSearch(list: SavedSearch[], id: string): SavedSearch[] {
  return list.filter((s) => s.id !== id)
}

/**
 * 重命名：只改关键词文字，空白与超长照保存时的口径处理。
 * 改完与另一条撞车时，以「保留被改的这条、去掉另一条」为准，避免出现两条相同的。
 */
export function renameSavedSearch(list: SavedSearch[], id: string, nextTerm: string): SavedSearch[] {
  const term = cleanTerm(nextTerm)
  if (!term) return list
  const target = list.find((s) => s.id === id)
  if (!target) return list
  const sig = searchSignature(target.kind, term)
  const rest = list.filter(
    (s) => s.id !== id && searchSignature(s.kind, s.term) !== sig,
  )
  const renamed: SavedSearch = { ...target, term }
  return [renamed, ...rest]
}

/* ------------------------------ 读写设备存储 ------------------------------ */

const memory = new Map<string, SavedSearch[]>()

export function peekSavedSearches(tokenId: string): SavedSearch[] | null {
  return memory.get(savedSearchKey(tokenId)) ?? null
}

export async function loadSavedSearches(
  kv: KV | null,
  tokenId: string,
): Promise<SavedSearch[]> {
  const hit = peekSavedSearches(tokenId)
  if (hit) return hit
  if (!kv) return []
  try {
    const list = parseSavedSearches(await kv.get(savedSearchKey(tokenId)))
    memory.set(savedSearchKey(tokenId), list)
    return list
  } catch {
    return []
  }
}

export async function saveSavedSearches(
  kv: KV | null,
  tokenId: string,
  list: SavedSearch[],
): Promise<void> {
  memory.set(savedSearchKey(tokenId), list)
  if (!kv) return
  try {
    await kv.set(savedSearchKey(tokenId), JSON.stringify(list))
  } catch {
    /* 存不下只影响下次启动，本轮界面用内存那份 */
  }
}

/** 换号 / 登出时调用：内存里那份属于上一个账号 */
export function clearSavedSearchMemory(): void {
  memory.clear()
}

/** 删号时调用：连同该账号落盘的那份一起删掉 */
export async function clearSavedSearches(kv: KV | null, tokenId: string): Promise<void> {
  memory.delete(savedSearchKey(tokenId))
  if (!kv) return
  try {
    await kv.remove(savedSearchKey(tokenId))
  } catch {
    /* 删不掉不影响主流程 */
  }
}
