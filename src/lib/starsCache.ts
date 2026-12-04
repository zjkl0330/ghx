/**
 * 星标列表的冷启动快照。
 *
 * 星标页原来只靠 `ResponseCache`（进程内，60 秒）。App 一被杀，内存缓存就没了，
 * 下次进来要按 50 条一页连拉三页才看得见第一屏 —— 星标多的人就是几秒白屏。
 *
 * 这里把第一页落到 Preferences / localStorage，下次冷启动先贴出来，再后台刷新。
 * 只存 60 条：够铺满两屏，也不至于让每次写入都把几百 KB 的 JSON 重写一遍。
 *
 * 和仓库列表快照同一套存储与同一个账号隔离维度（`ghx.snap.*.<账号 id>`），
 * 不额外引入新的数据面。
 *
 * 为什么要有一层内存缓存：Preferences 是异步 IPC，页面挂载后等它回来再
 * `setState`，中间那几十毫秒会先渲染一次「正在加载」。App 解锁时调
 * {@link primeStarsSnapshot} 把它读进内存，页面初始化就能同步拿到。
 */

import { loadSnapshot, saveSnapshot } from './snapshot'
import type { KV } from './storage'
import type { Repo } from './types'

/** 快照里最多留几条。第一页 50 条 + 一点余量，再多了只会拖慢 Preferences 写入 */
export const STAR_SNAPSHOT_LIMIT = 60

/**
 * 星标变化比仓库列表快（看到好项目随手就 star），三天前的列表拿来垫首屏
 * 还能接受；再久的就不摆出来了，免得「我明明刚 star 过」却找不到。
 */
export const STAR_SNAPSHOT_MAX_AGE = 3 * 24 * 60 * 60_000

const KIND = 'stars'

export interface StarsSnapshot {
  at: number
  data: Repo[]
}

/** 模块级缓存，按账号分。App 解锁时预热，页面挂载时同步读 */
const memory = new Map<string, StarsSnapshot>()

function usable(entry: StarsSnapshot, now: number): boolean {
  const age = now - entry.at
  return age >= 0 && age <= STAR_SNAPSHOT_MAX_AGE
}

export function peekStarsSnapshot(accountId: string | null | undefined): StarsSnapshot | null {
  if (!accountId) return null
  return memory.get(accountId) ?? null
}

/** 从设备存储读进内存。失败/过期都安静地跳过 */
export async function primeStarsSnapshot(
  kv: KV | null | undefined,
  accountId: string | null | undefined,
  now: number = Date.now(),
): Promise<StarsSnapshot | null> {
  if (!kv || !accountId) return null
  const hit = memory.get(accountId)
  if (hit && usable(hit, now)) return hit
  const snap = await loadSnapshot<Repo[]>(kv, KIND, accountId, now, STAR_SNAPSHOT_MAX_AGE)
  if (!snap || !Array.isArray(snap.data) || snap.data.length === 0) return null
  const entry = { at: snap.at, data: snap.data.slice(0, STAR_SNAPSHOT_LIMIT) }
  memory.set(accountId, entry)
  return entry
}

export async function saveStarsSnapshot(
  kv: KV | null | undefined,
  accountId: string | null | undefined,
  repos: Repo[],
  now: number = Date.now(),
): Promise<boolean> {
  if (!accountId || repos.length === 0) return false
  const data = repos.slice(0, STAR_SNAPSHOT_LIMIT)
  memory.set(accountId, { at: now, data })
  if (!kv) return false
  return saveSnapshot(kv, KIND, accountId, data, now)
}

export async function loadStarsSnapshot(
  kv: KV | null | undefined,
  accountId: string | null | undefined,
  now: number = Date.now(),
): Promise<StarsSnapshot | null> {
  if (!accountId) return null
  const hit = memory.get(accountId)
  if (hit && usable(hit, now)) return hit
  return primeStarsSnapshot(kv, accountId, now)
}

/** 锁定 / 切号时把内存那份一起丢掉，免得解密后的仓库名一直留在 JS 堆里 */
export function forgetStarsSnapshot(accountId: string | null | undefined): void {
  if (accountId) memory.delete(accountId)
}

/** 删账号时连设备存储一起清掉 */
export async function clearStarsSnapshot(
  kv: KV | null | undefined,
  accountId: string | null | undefined,
): Promise<void> {
  if (!accountId) return
  memory.delete(accountId)
  if (!kv) return
  try {
    await kv.remove(`ghx.snap.${KIND}.${accountId}`)
  } catch {
    /* 清不掉不影响使用 */
  }
}
