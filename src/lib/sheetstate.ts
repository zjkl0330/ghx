/**
 * 面板状态的短时留存（只在本次会话内有效）。
 *
 * 弹层都是条件渲染的：关掉就卸载，组件里的 useState 全丢。用户从商店点进某个应用、
 * 再退回来时，预期是「回到刚才那一页」—— 搜索词、平台筛选、滚到哪还在；复刻面板
 * 同理，退回来不该重新转一圈 skeleton。
 *
 * 做法：每个面板一个 key，把要留的字段塞进模块级 Map。挂载时读回、改动时写回。
 * 不落盘、不进 Preferences —— 这是「这次翻到哪」的临时位置，刷新页面就该回到初始。
 */

const box = new Map<string, unknown>()

/** 读回上次留的值；没有就给 fallback（不写入，避免把默认值也占住） */
export function recall<T>(key: string, fallback: T): T {
  return box.has(key) ? (box.get(key) as T) : fallback
}

/** 留一个值并原样返回，方便直接塞进 setState 的返回值位置 */
export function remember<T>(key: string, value: T): T {
  box.set(key, value)
  return value
}

export function forget(key: string): void {
  box.delete(key)
}

/** 按前缀清一批（切账号、换仓库时用） */
export function forgetPrefix(prefix: string): void {
  for (const k of [...box.keys()]) if (k.startsWith(prefix)) box.delete(k)
}

/** 测试与登出用：整个清空 */
export function forgetAll(): void {
  box.clear()
}

export function recallScroll(key: string): number {
  const y = recall(key, 0)
  return typeof y === 'number' && Number.isFinite(y) && y > 0 ? y : 0
}

export function rememberScroll(key: string, y: number): void {
  // 少数浏览器在列表缩短时会给负值或 NaN，一并挡掉
  if (Number.isFinite(y) && y >= 0) box.set(key, y)
}
