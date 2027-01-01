/**
 * 离线仓库快照的纯逻辑：容量预算、文件索引与搜索。
 *
 * 只保存已读过的少量文件（README + 用户点开的文件），不尝试整个 clone ——
 * WebView 里没有 git，全量下载仓库既不现实也没必要。
 */
export interface OfflineFile {
  path: string
  content: string
  at: number
}

export interface OfflineRepo {
  fullName: string
  branch: string
  savedAt: number
  files: Record<string, OfflineFile>
}

export const OFFLINE_STORAGE_KEY = 'ghx.offlinerepos.v1'
/** 单个仓库的默认容量上限（字符数），防本地存储被撑爆 */
export const OFFLINE_REPO_CHAR_LIMIT = 400_000

export function offlineKey(fullName: string, branch: string): string {
  return `${fullName.toLowerCase()}@${branch.toLowerCase()}`
}

export function putOfflineFile(
  repo: OfflineRepo,
  path: string,
  content: string,
  now = Date.now(),
  limit = OFFLINE_REPO_CHAR_LIMIT,
): OfflineRepo {
  const existing = repo.files[path]
  if (existing?.content === content) return repo
  const other = Object.values(repo.files)
    .filter((f) => f.path !== path)
    .reduce((n, f) => n + f.content.length, 0)
  const room = limit - other
  if (content.length > room) return repo
  return {
    ...repo,
    savedAt: now,
    files: { ...repo.files, [path]: { path, content, at: now } },
  }
}

/** 在已保存文件里搜索关键词，返回 path + 命中行 */
export function searchOffline(
  repo: OfflineRepo,
  query: string,
): Array<{ path: string; line: number; text: string }> {
  const kw = query.trim().toLowerCase()
  if (!kw) return []
  const out: Array<{ path: string; line: number; text: string }> = []
  for (const file of Object.values(repo.files).sort((a, b) => a.path.localeCompare(b.path))) {
    const lines = file.content.split('\n')
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(kw)) {
        out.push({ path: file.path, line: i + 1, text: lines[i].slice(0, 200) })
        if (out.length >= 100) return out
      }
    }
  }
  return out
}

export function offlineSize(repo: OfflineRepo): number {
  return Object.values(repo.files).reduce((n, f) => n + f.content.length, 0)
}
