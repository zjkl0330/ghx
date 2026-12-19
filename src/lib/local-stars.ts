/**
 * 无令牌模式的「本地收藏」。
 *
 * GitHub 匿名接口不能真的 star，所以无令牌模式下点星标只写本机：
 * 存一份 Repo 快照（名字、简介、star 数、语言等），星标页直接读这份。
 * 不写回 GitHub，也不会出现在别人的 star 列表里。
 *
 * 上限 300 条：本地收藏是便利功能，不是第二个数据库；超出后先淘汰最旧的。
 */

import type { Repo } from './types'

const KEY = 'ghx.localStars'
const MAX = 300

export interface LocalStar {
  repo: Repo
  at: number
}

function valid(item: unknown): item is LocalStar {
  const x = item as LocalStar
  return !!x && typeof x.at === 'number' && !!x.repo && typeof x.repo.full_name === 'string'
}

export function readLocalStars(): LocalStar[] {
  try {
    const raw = globalThis.localStorage?.getItem(KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(valid).slice(0, MAX) : []
  } catch {
    return []
  }
}

export function writeLocalStars(list: LocalStar[]): void {
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch {
    /* 写不进去只影响本地收藏，不影响浏览 */
  }
}

/** 收藏 / 取消收藏；返回新列表与本次是加还是删 */
export function toggleLocalStar(
  list: LocalStar[],
  repo: Repo,
  now: number = Date.now(),
): { list: LocalStar[]; starred: boolean } {
  const hit = list.find((x) => x.repo.full_name === repo.full_name)
  if (hit) {
    return { list: list.filter((x) => x.repo.full_name !== repo.full_name), starred: false }
  }
  return { list: [{ repo, at: now }, ...list].slice(0, MAX), starred: true }
}

export function localStarNames(list: LocalStar[]): Set<string> {
  return new Set(list.map((x) => x.repo.full_name))
}
