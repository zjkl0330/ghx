/**
 * 复刻上游更新提醒的「无视」清单。
 *
 * 用户明确不想再被某个 fork 的上游更新提醒打扰 —— 已经决定跟上游分道扬镳、
 * 或这个 fork 只是拿来存档。清单按 full_name 存（fork 的 full_name 含 owner，
 * 天然按账号区分），统一小写、忽略大小写比较，落本地 KV，跨会话保留。
 */

export const FORK_IGNORE_KEY = 'ghx.forkignore.v1'

/** 读取本地保存的无视清单；损坏数据按空清单处理，非法条目跳过 */
export function parseForkIgnore(raw: string | null | undefined): Set<string> {
  const out = new Set<string>()
  if (!raw) return out
  let list: unknown
  try {
    list = JSON.parse(raw)
  } catch {
    return out
  }
  if (!Array.isArray(list)) return out
  for (const item of list) {
    if (typeof item === 'string' && item.includes('/')) {
      out.add(item.trim().toLowerCase())
    }
  }
  return out
}

export function serializeForkIgnore(list: Iterable<string>): string {
  return JSON.stringify([...list])
}
