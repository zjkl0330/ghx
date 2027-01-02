/**
 * 通知暂缓（Snooze）：把一条通知从收件箱里藏起来，到点自动回来。
 *
 * GitHub 没有暂缓接口，这是纯本地的「稍后再看」：状态按账号分开存在设备上，
 * 只影响本机显示，不改变 GitHub 上的已读/订阅状态。
 */

import type { KV } from './storage'

/** 最多记多少条暂缓：正常用不到，防落盘文件无限长 */
export const NOTIF_SNOOZE_MAX = 200

export const GUEST_SNOOZE_ID = 'anon'

/** 预设时长：按钮上显示的文案与实际毫秒数放一起，避免两处各写一份 */
export const SNOOZE_PRESETS = [
  { key: '1h', label: '1 小时后', ms: 3600_000 },
  { key: '3h', label: '3 小时后', ms: 3 * 3600_000 },
  { key: '1d', label: '明天', ms: 24 * 3600_000 },
  { key: '1w', label: '下周', ms: 7 * 24 * 3600_000 },
] as const

export type SnoozePresetKey = (typeof SNOOZE_PRESETS)[number]['key']

export interface NotifSnooze {
  /** 通知线程 id */
  id: string
  /** 到期时刻（毫秒时间戳）：到点之后这条重新出现在收件箱里 */
  until: number
}

export function notifSnoozeKey(tokenId: string): string {
  return `ghx.notifsnooze.v1.${tokenId || GUEST_SNOOZE_ID}`
}

export function snoozePreset(key: string) {
  return SNOOZE_PRESETS.find((p) => p.key === key) ?? null
}

/** 按预设算到期时刻；预设不认识时返回 null */
export function snoozeUntil(now: number, key: string): number | null {
  const p = snoozePreset(key)
  return p ? now + p.ms : null
}

/** 剩余时间的口语描述：到点返回「已到期」 */
export function snoozeLeftText(until: number, now: number): string {
  const ms = until - now
  if (!(ms > 0)) return '已到期'
  const m = Math.ceil(ms / 60_000)
  if (m < 60) return `${m} 分钟后`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} 小时后`
  return `${Math.round(h / 24)} 天后`
}

/** 解析落盘的那份：形状不对就丢掉，同 id 只留第一条 */
export function parseSnoozes(raw: string | null): NotifSnooze[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const out: NotifSnooze[] = []
    const seen = new Set<string>()
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const obj = item as Record<string, unknown>
      const id = typeof obj.id === 'string' ? obj.id.trim() : ''
      const until = typeof obj.until === 'number' && Number.isFinite(obj.until) ? obj.until : 0
      if (!id || until <= 0) continue
      if (seen.has(id)) continue
      seen.add(id)
      out.push({ id, until })
      if (out.length >= NOTIF_SNOOZE_MAX) break
    }
    return out
  } catch {
    return []
  }
}

/** 加一条暂缓：同一线程再暂缓就覆盖到期时刻并置顶 */
export function addSnooze(
  list: NotifSnooze[],
  id: string,
  until: number,
  max = NOTIF_SNOOZE_MAX,
): NotifSnooze[] {
  const key = id.trim()
  if (!key || !Number.isFinite(until) || until <= 0) return list.slice()
  const rest = list.filter((s) => s.id !== key)
  return [{ id: key, until: Math.round(until) }, ...rest].slice(0, max)
}

export function removeSnooze(list: NotifSnooze[], id: string): NotifSnooze[] {
  return list.filter((s) => s.id !== id)
}

/** 清掉已到期的：now 时刻到期的不再保留（回来才算） */
export function pruneSnoozes(list: NotifSnooze[], now: number): NotifSnooze[] {
  return list.filter((s) => s.until > now)
}

export function isSnoozed(list: NotifSnooze[], id: string, now: number): boolean {
  return list.some((s) => s.id === id && s.until > now)
}

export function findSnooze(list: NotifSnooze[], id: string, now: number): NotifSnooze | null {
  return list.find((s) => s.id === id && s.until > now) ?? null
}

/* ------------------------------ 读写设备存储 ------------------------------ */

const memory = new Map<string, NotifSnooze[]>()

export function peekSnoozes(tokenId: string): NotifSnooze[] | null {
  return memory.get(notifSnoozeKey(tokenId)) ?? null
}

export async function loadSnoozes(
  kv: KV | null,
  tokenId: string,
  now = Date.now(),
): Promise<NotifSnooze[]> {
  const hit = peekSnoozes(tokenId)
  if (hit) return pruneSnoozes(hit, now)
  if (!kv) return []
  try {
    const parsed = parseSnoozes(await kv.get(notifSnoozeKey(tokenId)))
    const live = pruneSnoozes(parsed, now)
    memory.set(notifSnoozeKey(tokenId), live)
    // 过期的顺手从盘上抹掉，别让它一直躺着
    if (live.length !== parsed.length) {
      await kv.set(notifSnoozeKey(tokenId), JSON.stringify(live))
    }
    return live
  } catch {
    return []
  }
}

export async function saveSnoozes(
  kv: KV | null,
  tokenId: string,
  list: NotifSnooze[],
): Promise<void> {
  memory.set(notifSnoozeKey(tokenId), list)
  if (!kv) return
  try {
    await kv.set(notifSnoozeKey(tokenId), JSON.stringify(list))
  } catch {
    /* 存不下只影响下次启动，本轮界面用内存那份 */
  }
}

/** 换号 / 登出时调用：内存里那份属于上一个账号 */
export function clearSnoozeMemory(): void {
  memory.clear()
}

/** 删号时调用：连同该账号落盘的那份一起删掉 */
export async function clearSnoozes(kv: KV | null, tokenId: string): Promise<void> {
  memory.delete(notifSnoozeKey(tokenId))
  if (!kv) return
  try {
    await kv.remove(notifSnoozeKey(tokenId))
  } catch {
    /* 删不掉不影响主流程 */
  }
}
