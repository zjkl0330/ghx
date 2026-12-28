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
export const MAX = 300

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

/* ---------------- 跨设备导出 / 导入（N11） ---------------- */

/**
 * 跨设备同步走文件，不走服务端。
 *
 * 线上同步需要后端，而本项目的红线就是「没有后端」。所以这里只做
 * 「导出成 JSON / 从 JSON 导入」：用户放进网盘、发给自己、塞进 Gist 都行，
 * 是不是要同步、什么时候同步，由用户自己决定。
 *
 * 文件里只有收藏本身（仓库快照 + 收藏时间），**不带账号、不带令牌** ——
 * 一份收藏列表被谁看到都不该有额外风险；仓库名本身是公开信息（私有仓库除外，
 * 导出前界面会提醒一句）。
 */
export const STARS_FILE_VERSION = 1

export interface StarsFile {
  version: number
  exportedAt: string
  stars: LocalStar[]
}

export function exportStarsJson(list: LocalStar[], now: Date = new Date()): string {
  const file: StarsFile = {
    version: STARS_FILE_VERSION,
    exportedAt: now.toISOString(),
    stars: list.slice(0, MAX),
  }
  return JSON.stringify(file, null, 2)
}

/** 必填字段补齐、可选字段原样保留；认不出 owner/name 的直接丢 */
function coerceStar(v: unknown, now: number): LocalStar | null {
  if (!v || typeof v !== 'object') return null
  const o = v as { repo?: Partial<Repo>; at?: unknown }
  const r = o.repo
  if (!r || typeof r.full_name !== 'string') return null
  const parts = r.full_name.split('/')
  if (parts.length !== 2) return null
  const [owner, name] = parts.map((s) => s.trim())
  if (!owner || !name) return null

  const repo: Repo = {
    id: typeof r.id === 'number' && Number.isFinite(r.id) ? r.id : 0,
    name,
    full_name: `${owner}/${name}`,
    owner,
    private: r.private === true,
    visibility: r.visibility === 'private' || r.visibility === 'internal' ? r.visibility : 'public',
    archived: r.archived === true,
    disabled: r.disabled === true,
    description: typeof r.description === 'string' ? r.description : null,
    language: typeof r.language === 'string' ? r.language : null,
    stargazers_count: typeof r.stargazers_count === 'number' ? r.stargazers_count : 0,
    forks_count: typeof r.forks_count === 'number' ? r.forks_count : 0,
    pushed_at: typeof r.pushed_at === 'string' ? r.pushed_at : new Date(now).toISOString(),
    default_branch: typeof r.default_branch === 'string' ? r.default_branch : 'main',
  }

  // 可选字段：只搬白名单里的，别把文件里塞的任意键带进 store
  const optional = [
    'homepage',
    'updated_at',
    'created_at',
    'topics',
    'license',
    'fork',
    'parent',
    'source',
    'subscribers_count',
    'is_template',
    'has_issues',
    'has_pull_requests',
    'has_projects',
    'has_wiki',
    'has_downloads',
    'has_discussions',
  ] as const
  for (const key of optional) {
    const value = (r as Record<string, unknown>)[key]
    if (value !== undefined) (repo as unknown as Record<string, unknown>)[key] = value
  }

  return { repo, at: typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : now }
}

export type StarsParse =
  | { ok: true; items: LocalStar[] }
  | { ok: false; error: string }

/**
 * 解析一份收藏文件。
 *
 * 兼容两种形状：本函数导出的 `{ stars: [...] }`，以及手写的裸数组
 * （有人会把列表直接贴成 JSON）。两种情况都只认 `repo.full_name`。
 */
export function parseStarsFile(text: string, now: number = Date.now()): StarsParse {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, error: '不是合法的 JSON 文件' }
  }
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object'
      ? (raw as { stars?: unknown }).stars
      : null
  if (!Array.isArray(list)) return { ok: false, error: '文件里没有 stars 数组' }

  const items: LocalStar[] = []
  for (const v of list) {
    const one = coerceStar(v, now)
    if (one) items.push(one)
  }
  if (!items.length) return { ok: false, error: '没有认得出的收藏（每条要有 owner/name）' }
  return { ok: true, items }
}

/**
 * 合并：已有条目优先（不覆盖本地收藏时间），新条目排在最前。
 * 重复按 `full_name` 不区分大小写判断 —— GitHub 的仓库名本来就不区分。
 */
export function mergeStars(
  cur: LocalStar[],
  incoming: LocalStar[],
  max: number = MAX,
): { list: LocalStar[]; added: number; skipped: number } {
  const seen = new Set(cur.map((x) => x.repo.full_name.toLowerCase()))
  const add: LocalStar[] = []
  let skipped = 0
  for (const it of incoming) {
    const key = it.repo.full_name.toLowerCase()
    if (seen.has(key)) {
      skipped += 1
      continue
    }
    seen.add(key)
    add.push(it)
  }
  return { list: [...add, ...cur].slice(0, max), added: add.length, skipped }
}
