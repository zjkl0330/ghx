/**
 * PR「已看过的文件」：和 GitHub 网页的 Viewed 勾选框同一套语义。
 *
 * GitHub 自己没有提供读写这个状态的接口（网页存在浏览器本地），
 * 所以这里按账号存在设备上，只影响本机显示，不改变 PR 本身。
 *
 * 存法是 `{ "owner/repo#12": ["a.ts", "b.md"] }`：
 * 按 PR 分组，某份 PR 里只看文件名（重命名后以新名字为准 —— 与 `PullFile.filename` 一致）。
 */

import type { KV } from './storage'

/** 最多记多少个 PR：正常翻不到这么多，防落盘文件无限长 */
export const PR_VIEWED_MAX_PRS = 60

/** 单个 PR 最多记多少个已看文件（GitHub 单个 PR 的上限是 3000，这里取个够用的值） */
export const PR_VIEWED_MAX_FILES = 1000

export const GUEST_PR_VIEWED_ID = 'anon'

export type PrViewedMap = Record<string, string[]>

export function prViewedKey(tokenId: string): string {
  return `ghx.prviewed.v1.${tokenId || GUEST_PR_VIEWED_ID}`
}

/** PR 的分组键：owner/repo#number */
export function prKeyOf(owner: string, repo: string, number: number): string {
  return `${owner}/${repo}#${Math.round(number)}`
}

/**
 * 解析落盘的那份。
 * 形状不对的整项丢掉；同一组里的重复文件名只留第一次出现的，并截到上限。
 */
export function parsePrViewed(raw: string | null): PrViewedMap {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: PrViewedMap = {}
    let groups = 0
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (groups >= PR_VIEWED_MAX_PRS) break
      if (!key.trim() || !Array.isArray(value)) continue
      const files: string[] = []
      const seen = new Set<string>()
      for (const item of value) {
        if (typeof item !== 'string') continue
        const name = item.trim()
        if (!name || seen.has(name)) continue
        seen.add(name)
        files.push(name)
        if (files.length >= PR_VIEWED_MAX_FILES) break
      }
      if (files.length === 0) continue
      out[key] = files
      groups++
    }
    return out
  } catch {
    return {}
  }
}

export function isViewed(map: PrViewedMap, prKey: string, filename: string): boolean {
  return (map[prKey] ?? []).includes(filename)
}

/**
 * 切换某个文件的已看状态。已看就移除，未看就加到末尾并截断。
 * 最后一个文件被取消时把整个 PR 键也删掉，别留空数组占位置。
 */
export function toggleViewed(
  map: PrViewedMap,
  prKey: string,
  filename: string,
  maxFiles = PR_VIEWED_MAX_FILES,
): PrViewedMap {
  const name = filename.trim()
  if (!name || !prKey) return { ...map }
  const cur = map[prKey] ?? []
  const next = cur.includes(name) ? cur.filter((f) => f !== name) : [...cur, name].slice(-maxFiles)
  const out: PrViewedMap = { ...map }
  if (next.length === 0) delete out[prKey]
  else out[prKey] = next
  // 组数上限：超了就丢掉最早的那个键（Object 的插入顺序即先后）
  const keys = Object.keys(out)
  if (keys.length > PR_VIEWED_MAX_PRS) {
    for (const k of keys.slice(0, keys.length - PR_VIEWED_MAX_PRS)) delete out[k]
  }
  return out
}

/**
 * 按当前 PR 真实的文件列表清掉不存在的已看项。
 *
 * 强推 / 文件被删之后，旧文件名会留在记录里 —— 「已看 3/2」这种数字就是从这里来的。
 * 传 `[]` 时表示「还没拉到文件列表」，这时原样保留。
 */
export function pruneViewed(map: PrViewedMap, prKey: string, present: string[]): PrViewedMap {
  if (!map[prKey]) return { ...map }
  if (present.length === 0) return { ...map }
  const set = new Set(present)
  const cur = map[prKey] ?? []
  const next = cur.filter((f) => set.has(f))
  // 一条都没少就原样返回，调用方拿引用比较可以省掉一次落盘
  if (next.length === cur.length) return map
  const out: PrViewedMap = { ...map }
  if (next.length === 0) delete out[prKey]
  else out[prKey] = next
  return out
}

/** 已看的文件名集合（给 DiffView 的受控 props 用） */
export function viewedSet(map: PrViewedMap, prKey: string): Set<string> {
  return new Set(map[prKey] ?? [])
}

/** 「已看 N/M」的计数；M 是当前 PR 的文件总数 */
export function viewedCount(map: PrViewedMap, prKey: string, files: string[]): number {
  if (files.length === 0) return 0
  const set = new Set(map[prKey] ?? [])
  let n = 0
  for (const f of files) if (set.has(f)) n++
  return n
}

/* ------------------------------ 读写设备存储 ------------------------------ */

const memory = new Map<string, PrViewedMap>()

export function peekPrViewed(tokenId: string): PrViewedMap | null {
  return memory.get(prViewedKey(tokenId)) ?? null
}

export async function loadPrViewed(kv: KV | null, tokenId: string): Promise<PrViewedMap> {
  const key = prViewedKey(tokenId)
  const hit = memory.get(key)
  if (hit) return hit
  if (!kv) return {}
  try {
    const parsed = parsePrViewed(await kv.get(key))
    memory.set(key, parsed)
    return parsed
  } catch {
    return {}
  }
}

export async function savePrViewed(kv: KV | null, tokenId: string, map: PrViewedMap): Promise<void> {
  const key = prViewedKey(tokenId)
  memory.set(key, map)
  if (!kv) return
  try {
    await kv.set(key, JSON.stringify(map))
  } catch {
    /* 存不下只影响下次启动，本轮界面用内存那份 */
  }
}

/** 换号 / 登出时调用：内存里那份属于上一个账号 */
export function clearPrViewedMemory(): void {
  memory.clear()
}

/** 删号时调用：连同该账号落盘的那份一起删掉 */
export async function clearPrViewed(kv: KV | null, tokenId: string): Promise<void> {
  const key = prViewedKey(tokenId)
  memory.delete(key)
  if (!kv) return
  try {
    await kv.remove(key)
  } catch {
    /* 删不掉不影响主流程 */
  }
}
