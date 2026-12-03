/**
 * 代码浏览与单文件编辑。
 *
 * 坑（都踩过或写在文档里）：
 * - `/contents/{path}` 目录返回数组、文件返回对象，形状不一样；
 * - base64 带换行，解码前要清掉；
 * - 超过 1MB 的文件 `content` 是空的，得用 raw 媒体类型重新取；
 * - 更新/删除必须带 `sha`，否则 409 —— 这是防覆盖别人提交的乐观锁；
 * - UTF-8 中文不能直接 `btoa`，会抛 InvalidCharacterError；
 * - 写 `.github/workflows/*` 需要额外的 `workflow` scope，缺 scope 有时返回 404 而不是 403。
 */

import type { ApiClient, GitHubClient } from './api'
import { nextPage } from './paging'

export type ContentType = 'file' | 'dir' | 'symlink' | 'submodule'

export interface ContentItem {
  type: ContentType
  name: string
  path: string
  sha: string
  size: number
  download_url?: string | null
  html_url?: string | null
  /** 只在单文件请求里出现 */
  content?: string
  encoding?: string
  target?: string
}

export interface CommitAuthor {
  name: string
  date: string
}

export interface CommitItem {
  sha: string
  commit: { message: string; author: CommitAuthor | null; committer?: CommitAuthor | null }
  author: { login: string; avatar_url?: string } | null
  html_url?: string
}

/** 从 base64 里取 UTF-8 文本。GitHub 会塞换行，必须清掉 */
export function decodeBase64Utf8(b64: string): string {
  const clean = (b64 ?? '').replace(/[\r\n\s]/g, '')
  if (!clean) return ''
  const bin = atob(clean)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i)
  return new TextDecoder().decode(bytes)
}

/** UTF-8 文本转 base64。裸 btoa 遇到中文会抛错，必须按字节走 */
export function encodeBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  // 分块，避免大文件时 String.fromCharCode 参数过多爆栈
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(bin)
}

const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svg)$/i
const BINARY_EXT =
  /\.(zip|gz|tgz|bz2|xz|7z|rar|pdf|docx?|xlsx?|pptx?|jar|apk|aar|exe|dll|so|dylib|a|o|class|wasm|mp3|mp4|mov|avi|mkv|ttf|otf|woff2?|psd|sketch|bin|dat)$/i

export function isImagePath(path: string): boolean {
  return IMAGE_EXT.test(path)
}

/** 二进制文件不给看文本视图，直接提示「下载/用外部应用打开」 */
export function isBinaryPath(path: string): boolean {
  return BINARY_EXT.test(path) && !isImagePath(path)
}

/** 语言名，用于代码块标题与着色提示 */
export function languageOf(path: string): string {
  // 路径缺失时不要抛：调用点在渲染里，抛一次就是整页白屏
  if (!path) return '文本'
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  const map: Record<string, string> = {
    ts: 'TypeScript',
    tsx: 'TSX',
    js: 'JavaScript',
    jsx: 'JSX',
    mjs: 'JavaScript',
    cjs: 'JavaScript',
    py: 'Python',
    go: 'Go',
    rs: 'Rust',
    java: 'Java',
    kt: 'Kotlin',
    swift: 'Swift',
    c: 'C',
    h: 'C',
    cpp: 'C++',
    cc: 'C++',
    cs: 'C#',
    rb: 'Ruby',
    php: 'PHP',
    sh: 'Shell',
    bash: 'Shell',
    zsh: 'Shell',
    ps1: 'PowerShell',
    sql: 'SQL',
    json: 'JSON',
    yml: 'YAML',
    yaml: 'YAML',
    toml: 'TOML',
    md: 'Markdown',
    css: 'CSS',
    scss: 'SCSS',
    html: 'HTML',
    xml: 'XML',
    gradle: 'Gradle',
    dockerfile: 'Dockerfile',
    vue: 'Vue',
    svelte: 'Svelte',
    lua: 'Lua',
    dart: 'Dart',
  }
  if (/^dockerfile$/i.test(path.split('/').pop() ?? '')) return 'Dockerfile'
  if (/^makefile$/i.test(path.split('/').pop() ?? '')) return 'Makefile'
  // 没有扩展名的（LICENSE、CODEOWNERS）当普通文本，别把文件名当语言
  if (!(path.split('/').pop() ?? '').includes('.')) return '文本'
  return map[ext] ?? (ext ? ext.toUpperCase() : '文本')
}

/** 目录在前、文件在后，各自按名字排；大小写不敏感 */
export function sortEntries(items: ContentItem[]): ContentItem[] {
  return [...items].sort((a, b) => {
    const ad = a.type === 'dir' ? 0 : 1
    const bd = b.type === 'dir' ? 0 : 1
    if (ad !== bd) return ad - bd
    return a.name.localeCompare(b.name, 'zh-Hans-CN', { sensitivity: 'base' })
  })
}

/** 目录项按扩展名分组计数，给「这个目录里都是什么」一行摘要 */
export function summarizeDir(items: ContentItem[]): string {
  const dirs = items.filter((i) => i.type === 'dir').length
  const files = items.length - dirs
  const langs = new Map<string, number>()
  for (const f of items) {
    if (f.type !== 'file') continue
    const lang = languageOf(f.path)
    langs.set(lang, (langs.get(lang) ?? 0) + 1)
  }
  const top = [...langs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)
  const parts = [`${dirs} 个目录`, `${files} 个文件`]
  if (top.length > 0) parts.push(top.map(([k, v]) => `${k}×${v}`).join('、'))
  return parts.join(' · ')
}

/** 行号视图：把文本切成行，附带行号 */
export function withLineNumbers(text: string): { no: number; text: string }[] {
  return text.split('\n').map((line, i) => ({ no: i + 1, text: line }))
}

/** 单文件内容体积上限：再大就不在手机上打开了 */
export const MAX_VIEW_BYTES = 600_000

/* ---------------- 新建 / 上传 ---------------- */

/** 拼仓库内路径。目录末尾的斜杠去掉、文件名开头的斜杠去掉，避免出现 `docs//a.md` */
export function joinPath(dir: string, name: string): string {
  const d = dir.replace(/^\/+|\/+$/g, '')
  const n = name.replace(/^\/+/, '')
  return d ? `${d}/${n}` : n
}

/** 取路径的目录部分；根目录返回空串。新建时用它预填 */
export function dirOf(path: string): string {
  const p = path.replace(/\/+$/, '')
  const i = p.lastIndexOf('/')
  return i < 0 ? '' : p.slice(0, i)
}

/**
 * 上传体积上限。
 *
 * 文本走「读成字符串 → 再 base64」，链路里已经没有原始字节；
 * 二进制走原生 Base64，插件侧同样限 8 MB —— 两边对齐，免得选完文件才失败。
 * 再大的东西（APK、模型权重）本来就不该进 git，走 Release 附件。
 */
export const UPLOAD_TEXT_MAX = 2 * 1024 * 1024
export const UPLOAD_BIN_MAX = 8 * 1024 * 1024

/**
 * 是否按二进制上传。
 * 判据是扩展名而不是内容嗅探：用户选的是 png，就算前 16 字节恰好是合法 UTF-8，
 * 当文本读也会把后面的字节弄坏。
 */
export function isBinaryName(name: string): boolean {
  return isImagePath(name) || BINARY_EXT.test(name)
}

/** 提交信息默认文案 */
export function uploadMessage(name: string, mode: 'new' | 'upload'): string {
  return mode === 'upload' ? `上传 ${name}` : `创建 ${name}`
}

/**
 * 写前校验路径。返回错误文案，没问题返回 null。
 *
 * `..` 必须挡掉：GitHub 会把 `a/../b` 当字面路径建一个奇怪的目录，
 * 而不是像文件系统那样解析 —— 用户看到一堆莫名目录才知道写错了。
 */
export function checkNewPath(raw: string): string | null {
  const p = raw.trim().replace(/^\/+/, '')
  if (!p) return '填个文件名吧'
  if (p.endsWith('/')) return '路径要以文件名结尾'
  if (p.includes('//')) return '路径里不能有连续的斜杠'
  if (p.split('/').some((s) => s === '.' || s === '..')) return '路径里不能有 . 或 ..'
  return null
}

/** 人类可读的体积，用于超限提示 */
export function formatLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${Math.round(bytes / 1024)} KB`
}

/* ---------------- 网络 ---------------- */

const encPath = (path: string) => path.split('/').filter(Boolean).map(encodeURIComponent).join('/')

/** 列目录。path 为空表示根 */
export async function listDir(
  client: ApiClient,
  owner: string,
  repo: string,
  path = '',
  ref?: string,
): Promise<ContentItem[]> {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : ''
  const tail = encPath(path)
  const { data } = await client.request<ContentItem[] | ContentItem>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${tail ? `/${tail}` : ''}${q}`,
  )
  if (Array.isArray(data)) return sortEntries(data)
  throw new Error('这个路径不是目录')
}

/**
 * 读单个文件。返回文本内容与 sha。
 * 大文件（>1MB）API 不给 content，改用 raw 媒体类型重取一次。
 */
export async function getFile(
  client: GitHubClient,
  owner: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<{ item: ContentItem; text: string; truncated: boolean }> {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : ''
  const tail = encPath(path)
  const { data: item } = await client.request<ContentItem>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${tail}${q}`,
  )
  if (Array.isArray(item as unknown)) throw new Error('这个路径是目录')

  if (item.encoding === 'base64' && item.content) {
    const text = decodeBase64Utf8(item.content)
    return { item, text, truncated: false }
  }
  // 大文件：content 为空，走 raw
  const raw = await client.rawText(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${tail}${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`,
    { accept: 'application/vnd.github.raw' },
  )
  return { item, text: raw.text, truncated: raw.truncated }
}

/**
 * 读路径元信息。
 * 目录返回数组、文件返回对象，调用方必须判断形状 —— 这是 GitHub 的历史设计。
 */
export async function getMeta(
  client: ApiClient,
  owner: string,
  repo: string,
  path: string,
  ref?: string,
): Promise<ContentItem | ContentItem[]> {
  const q = ref ? `?ref=${encodeURIComponent(ref)}` : ''
  const seg = encPath(path)
  const { data } = await client.request<ContentItem | ContentItem[]>(
    // 根目录不加尾斜杠：仓库页用 listDir 拼的是 `/contents`，
    // 这边拼成 `/contents/` 就成了两个缓存键，同一次点击白打两次网络
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents${seg ? `/${seg}` : ''}${q}`,
  )
  return data
}

/**
 * 新建或更新文件。
 * `sha` 是已存在文件的乐观锁：不传就是新建，传了就是覆盖；
 * 远端在这期间变过会 409，提示用户重新打开。
 *
 * `encoding: 'base64'` 是给上传二进制用的 —— 图片、压缩包没法当 UTF-8 文本读，
 * 硬转会在第一个非法字节处变成替换字符。文本仍然走 encodeBase64Utf8，
 * 调用方不用自己处理中文（btoa 遇到非 Latin-1 会直接抛）。
 */
export async function putFile(
  client: ApiClient,
  owner: string,
  repo: string,
  input: {
    path: string
    content: string
    message: string
    sha?: string
    branch?: string
    encoding?: 'utf-8' | 'base64'
  },
) {
  const body: Record<string, unknown> = {
    message: input.message,
    content: input.encoding === 'base64' ? input.content : encodeBase64Utf8(input.content),
  }
  if (input.sha) body.sha = input.sha
  if (input.branch) body.branch = input.branch
  const { data } = await client.request<{ content: ContentItem; commit: { sha: string } }>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encPath(input.path)}`,
    { method: 'PUT', body: JSON.stringify(body) },
  )
  return data
}

export async function deleteFile(
  client: ApiClient,
  owner: string,
  repo: string,
  input: { path: string; message: string; sha: string; branch?: string },
) {
  const body: Record<string, unknown> = { message: input.message, sha: input.sha }
  if (input.branch) body.branch = input.branch
  await client.request<null>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encPath(input.path)}`,
    { method: 'DELETE', body: JSON.stringify(body) },
  )
}

export interface CommitPageResult {
  items: CommitItem[]
  /** 下一页页码，null 表示到底 */
  next: number | null
}

/**
 * 提交历史（一页）。传 path 就只看这个文件的历史。
 *
 * 为什么单独给一页而不是「一次拉到底」：仓库动辄几千次提交，
 * 全量拉十页既慢又容易把配额烧光，用户九成情况下只看最近几条。
 */
export async function listCommitsPage(
  client: ApiClient,
  owner: string,
  repo: string,
  opts: { path?: string; ref?: string; page?: number; perPage?: number; fresh?: boolean } = {},
): Promise<CommitPageResult> {
  const perPage = opts.perPage ?? 30
  const page = opts.page ?? 1
  const query = new URLSearchParams({ per_page: String(perPage), page: String(page) })
  if (opts.path) query.set('path', opts.path)
  if (opts.ref) query.set('sha', opts.ref)
  const res = await client.request<CommitItem[]>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits?${query.toString()}`,
    {},
    { fresh: opts.fresh },
  )
  const items = res.data ?? []
  return { items, next: nextPage(res.link, page, items.length, perPage) }
}

/**
 * 合并两页提交，按 sha 去重。
 *
 * 去重不是洁癖：force push 或分页边界上服务端可能吐出重复项，
 * 重复的 React key 会让列表跳一下，还会把「已加载 N 条」这个数字算多。
 */
export function mergeCommits(prev: CommitItem[], incoming: CommitItem[]): CommitItem[] {
  const seen = new Set(prev.map((c) => c.sha))
  const out = [...prev]
  for (const c of incoming) {
    if (seen.has(c.sha)) continue
    seen.add(c.sha)
    out.push(c)
  }
  return out
}

/** 提交历史。传 path 就只看这个文件的历史 */
export async function listCommits(
  client: ApiClient,
  owner: string,
  repo: string,
  opts: { path?: string; ref?: string; page?: number; perPage?: number; fresh?: boolean } = {},
): Promise<CommitItem[]> {
  const res = await listCommitsPage(client, owner, repo, opts)
  return res.items
}

export interface CommitDetail extends CommitItem {
  stats?: { additions: number; deletions: number; total: number }
  files?: { filename: string; status: string; additions: number; deletions: number; patch?: string }[]
}

export async function getCommit(
  client: ApiClient,
  owner: string,
  repo: string,
  sha: string,
): Promise<CommitDetail> {
  const { data } = await client.request<CommitDetail>(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`,
  )
  return data
}

/** 单次提交的完整 diff（纯文本），用于「这次提交改了什么」 */
export async function commitDiff(client: GitHubClient, owner: string, repo: string, sha: string) {
  return client.rawText(
    `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/commits/${encodeURIComponent(sha)}`,
    { accept: 'application/vnd.github.diff', maxBytes: 400_000 },
  )
}

/** 提交信息的第一行，列表里只显示这个 */
export function commitTitle(message: string): string {
  return (message ?? '').split('\n')[0].trim() || '(无提交信息)'
}

/** 统一的错误提示：写工作流文件缺 scope 时 GitHub 会给 404，得单独解释 */
export function writeErrorHint(path: string, status: number): string | null {
  if (status === 409) return '远端在你编辑期间有新提交，请关掉重开再改'
  if (status === 422) return '同名文件已存在，或路径不合法；换个文件名，或先打开那个文件再改'
  if (status === 404 && /^\.github\/workflows\//.test(path)) {
    return '写工作流文件需要令牌带 workflow 权限，缺权限时 GitHub 返回的是 404'
  }
  return null
}
